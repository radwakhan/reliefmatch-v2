import React, { useState } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  AlertOctagon,
  BatteryCharging,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Grid,
  MapPin,
  Navigation,
  Package,
  PanelRightClose,
  PanelRightOpen,
  Route,
} from "lucide-react";
import OperationsMap from "../components/OperationsMap";
import TacticalMap from "../components/TacticalMap";
import TransportBar from "../components/TransportBar";
import InjectEmergencyModal from "../components/InjectEmergencyModal";
import {
  EmergencyStatusBadge,
  MissionProgressBar,
  PriorityBadge,
  RobotStatusBadge,
} from "../components/StatusBadge";
import { useSimulation } from "../context/SimulationContext";
import {
  ROBOT_COLORS,
  describeRobotActivity,
  formatCoord,
} from "../utils/formatters";
import { formatLocalDepotLabel, gridToLngLat } from "../utils/geoProjection";

export default function CommandCenter() {
  const {
    simState,
    loading,
    showNotice,
    addObstacle,
    removeObstacle,
    injectEmergency,
    generateScenario,
  } = useSimulation();

  const [mapMode, setMapMode] = useState("operations"); // "operations" (default) | "technical"
  const [activeTool, setActiveTool] = useState("inspect");
  const [selectedEntity, setSelectedEntity] = useState(null);
  const [injectCoords, setInjectCoords] = useState(null);
  const [showScenarioModal, setShowScenarioModal] = useState(false);
  const [scenarioPick, setScenarioPick] = useState("Urban Earthquake");
  const [seedPick, setSeedPick] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const [openPanels, setOpenPanels] = useState({
    fleet: true,
    missions: false,
    logs: true,
  });

  if (loading || !simState) {
    return (
      <div className="flex h-full items-center justify-center text-sm font-mono text-cmd-muted">
        CONNECTING TO RELIEF-MATCH SIMULATION ENGINE...
      </div>
    );
  }

  const emergencies = simState.grid?.emergencies || [];
  const fleet = simState.fleet || [];
  const missions = simState.missions || [];
  const analytics = simState.analytics || {};
  const logs = simState.logs || [];

  const criticalCount = emergencies.filter(
    (e) => e.priority === "Critical" && e.status !== "Fulfilled"
  ).length;
  const activeRobotsCount = fleet.filter((r) => r.status !== "IDLE").length;

  const kpis = [
    {
      label: "Incidents",
      value: emergencies.length,
      icon: AlertOctagon,
      accent: "text-cmd-text",
    },
    {
      label: "Critical",
      value: criticalCount,
      icon: Activity,
      accent: criticalCount > 0 ? "text-cmd-critical" : "text-cmd-success",
    },
    {
      label: "Fleet Active",
      value: `${activeRobotsCount}/${fleet.length}`,
      icon: Bot,
      accent: "text-cmd-accent",
    },
    {
      label: "Delivered",
      value: analytics.completed_missions ?? 0,
      icon: CheckCircle2,
      accent: "text-cmd-success",
    },
    {
      label: "Fulfillment",
      value: `${analytics.resource_fulfillment_pct ?? 0}%`,
      icon: Package,
      accent: "text-cmd-path",
    },
    {
      label: "Replans",
      value: analytics.replanning_events ?? 0,
      icon: Route,
      accent: "text-cmd-warning",
    },
  ];

  const handleCellAction = async (tool, x, y) => {
    if (tool === "add_obstacle") {
      await addObstacle(x, y);
    } else if (tool === "remove_obstacle") {
      await removeObstacle(x, y);
    } else if (tool === "inject_emergency") {
      setInjectCoords({ x, y });
    }
  };

  const togglePanel = (key) =>
    setOpenPanels((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      className="flex flex-col gap-2 lg:h-[calc(100vh-4rem)] lg:overflow-hidden"
    >
      {/* Top KPI + Map Mode Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 flex-1 min-w-0">
          {kpis.map((kpi) => {
            const Icon = kpi.icon;
            return (
              <div
                key={kpi.label}
                className="flex items-center justify-between bg-cmd-surface/85 border border-cmd-border/50 px-2.5 py-1 rounded-sm"
              >
                <div>
                  <div className="text-[9px] font-mono uppercase tracking-wider text-cmd-muted">
                    {kpi.label}
                  </div>
                  <div className={`text-sm font-mono font-semibold tabular-nums ${kpi.accent}`}>
                    {kpi.value}
                  </div>
                </div>
                <Icon className={`h-3.5 w-3.5 ${kpi.accent} opacity-75`} />
              </div>
            );
          })}
        </div>

        {/* Prominent Two-Mode Toggle + Telemetry Drawer Toggle */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="inline-flex bg-cmd-surface border border-cmd-border/70 rounded-sm p-0.5">
            <button
              type="button"
              onClick={() => setMapMode("operations")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm transition-colors ${
                mapMode === "operations"
                  ? "bg-cmd-accent text-cmd-bg font-semibold"
                  : "text-cmd-muted hover:text-cmd-text"
              }`}
            >
              <MapPin className="h-3.5 w-3.5" />
              Operations Map
            </button>
            <button
              type="button"
              onClick={() => setMapMode("technical")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm transition-colors ${
                mapMode === "technical"
                  ? "bg-cmd-accent text-cmd-bg font-semibold"
                  : "text-cmd-muted hover:text-cmd-text"
              }`}
            >
              <Grid className="h-3.5 w-3.5" />
              Technical Grid
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? "Collapse telemetry panel" : "Expand telemetry panel"}
            className="hidden lg:inline-flex items-center gap-1 px-2 py-1.5 text-xs border border-cmd-border/70 bg-cmd-surface rounded-sm text-cmd-muted hover:text-cmd-text"
          >
            {sidebarOpen ? (
              <PanelRightClose className="h-3.5 w-3.5" />
            ) : (
              <PanelRightOpen className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Dominant Map Workspace + Collapsible Operations Drawer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 flex-1 min-h-0">
        <div
          className={`${
            sidebarOpen ? "lg:col-span-9" : "lg:col-span-12"
          } flex flex-col gap-2 min-w-0 min-h-[400px] lg:min-h-0`}
        >
          <TransportBar onOpenScenarioModal={() => setShowScenarioModal(true)} />
          {mapMode === "operations" ? (
            <OperationsMap
              simState={simState}
              activeTool={activeTool}
              onToolChange={setActiveTool}
              selectedEntity={selectedEntity}
              onSelectEntity={setSelectedEntity}
              onCellAction={handleCellAction}
              onInvalidAction={(msg) => showNotice("error", msg)}
              onSwitchToTechnical={() => setMapMode("technical")}
              onFullscreenChange={(fs) => {
                if (fs) setSidebarOpen(false);
              }}
              className="flex-1 min-h-0"
            />
          ) : (
            <TacticalMap
              simState={simState}
              activeTool={activeTool}
              onToolChange={setActiveTool}
              selectedEntity={selectedEntity}
              onSelectEntity={setSelectedEntity}
              onCellAction={handleCellAction}
              onInvalidAction={(msg) => showNotice("error", msg)}
              className="flex-1 min-h-0"
            />
          )}
        </div>

        {/* Collapsible Fleet, Emergency & Agent Drawer */}
        {sidebarOpen && (
          <div className="lg:col-span-3 flex flex-col gap-2 min-w-0 min-h-0 overflow-y-auto pr-0.5">
            {selectedEntity && (
              <div className="border border-cmd-accent/40 bg-cmd-elevated/90 p-2.5 rounded-sm text-xs shrink-0">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-mono text-[11px] font-semibold text-cmd-accent uppercase">
                    {selectedEntity.type} · {selectedEntity.id}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedEntity(null)}
                    className="text-[10px] font-mono text-cmd-muted hover:text-cmd-text"
                  >
                    CLOSE
                  </button>
                </div>
                {selectedEntity.type === "robot" && (
                  <div className="space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-cmd-text">
                        {selectedEntity.data.robot_type}
                      </span>
                      <RobotStatusBadge status={selectedEntity.data.status} compact />
                    </div>
                    <div className="text-cmd-muted leading-snug">
                      {describeRobotActivity(selectedEntity.data, missions, emergencies)}
                    </div>
                    <div className="font-mono text-[10px] text-cmd-path">
                      Grid {formatCoord(selectedEntity.data.pos)} ·{" "}
                      {(() => {
                        const [lng, lat] = gridToLngLat(
                          selectedEntity.data.pos[0],
                          selectedEntity.data.pos[1]
                        );
                        return `${lat.toFixed(4)}°N, ${lng.toFixed(4)}°E`;
                      })()}
                    </div>
                    <div className="font-mono text-[10px] text-cmd-muted">
                      Battery {selectedEntity.data.battery}% · Cargo{" "}
                      {selectedEntity.data.cargo_quantity}/{selectedEntity.data.max_capacity}
                    </div>
                  </div>
                )}
                {selectedEntity.type === "emergency" && (
                  <div className="space-y-1 text-[11px]">
                    <div className="flex items-center gap-2">
                      <PriorityBadge priority={selectedEntity.data.priority} />
                      <EmergencyStatusBadge status={selectedEntity.data.status} />
                    </div>
                    <div className="text-cmd-text">{selectedEntity.data.description}</div>
                    <div className="font-mono text-[10px] text-cmd-muted">
                      Delivered {selectedEntity.data.delivered_quantity}/
                      {selectedEntity.data.original_quantity} × {selectedEntity.data.resource}
                    </div>
                  </div>
                )}
                {selectedEntity.type === "base" && (
                  <div className="font-mono text-[11px] text-cmd-text">
                    {formatLocalDepotLabel(selectedEntity.data.location_name, selectedEntity.data.name)} ·{" "}
                    {formatCoord(selectedEntity.data.pos)}
                  </div>
                )}
                {selectedEntity.type === "cell" && (
                  <div className="font-mono text-[11px] text-cmd-muted">
                    Sector {formatCoord(selectedEntity.data.pos)} · {selectedEntity.data.terrain}
                  </div>
                )}
              </div>
            )}

            {/* Collapsible Fleet Panel */}
            <div className="bg-cmd-surface/90 border border-cmd-border/60 rounded-sm shrink-0">
              <button
                type="button"
                onClick={() => togglePanel("fleet")}
                className="w-full flex items-center justify-between px-2.5 py-2 bg-cmd-elevated/50 text-xs font-semibold hover:bg-cmd-elevated/80 transition-colors"
              >
                <span className="inline-flex items-center gap-1.5">
                  {openPanels.fleet ? (
                    <ChevronDown className="h-3.5 w-3.5 text-cmd-muted" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-cmd-muted" />
                  )}
                  <Bot className="h-3.5 w-3.5 text-cmd-accent" />
                  Fleet Operations
                </span>
                <span className="font-mono text-[10px] text-cmd-muted">
                  {activeRobotsCount}/{fleet.length}
                </span>
              </button>

              {openPanels.fleet && (
                <div className="divide-y divide-cmd-border/40 max-h-56 overflow-y-auto">
                  {fleet.map((bot) => {
                    const activeMission = bot.mission_id
                      ? missions.find((m) => m.id === bot.mission_id)
                      : null;
                    return (
                      <button
                        key={bot.id}
                        type="button"
                        onClick={() =>
                          setSelectedEntity({ type: "robot", id: bot.id, data: bot })
                        }
                        className="w-full text-left px-2.5 py-2 hover:bg-cmd-elevated/40 transition-colors space-y-1"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="h-2 w-2 rounded-full shrink-0"
                              style={{
                                backgroundColor: ROBOT_COLORS[bot.robot_type] || "#00C2A8",
                              }}
                            />
                            <span className="font-mono text-xs font-semibold">{bot.id}</span>
                            <span className="text-[10px] text-cmd-muted truncate">
                              {bot.robot_type}
                            </span>
                          </div>
                          <RobotStatusBadge status={bot.status} compact />
                        </div>

                        <div className="text-[11px] text-cmd-text/85 leading-snug">
                          {describeRobotActivity(bot, missions, emergencies)}
                        </div>

                        {activeMission && (
                          <MissionProgressBar mission={activeMission} robot={bot} />
                        )}

                        <div className="flex items-center justify-between text-[10px] font-mono text-cmd-muted">
                          <span>
                            {formatCoord(bot.pos)} · {bot.cargo_quantity}/{bot.max_capacity}u
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <BatteryCharging className="h-3 w-3 text-cmd-success" />
                            {bot.battery.toFixed(0)}%
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Collapsible Emergency Shelters Panel */}
            <div className="bg-cmd-surface/90 border border-cmd-border/60 rounded-sm shrink-0">
              <button
                type="button"
                onClick={() => togglePanel("missions")}
                className="w-full flex items-center justify-between px-2.5 py-2 bg-cmd-elevated/50 text-xs font-semibold hover:bg-cmd-elevated/80 transition-colors"
              >
                <span className="inline-flex items-center gap-1.5">
                  {openPanels.missions ? (
                    <ChevronDown className="h-3.5 w-3.5 text-cmd-muted" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-cmd-muted" />
                  )}
                  <Navigation className="h-3.5 w-3.5 text-cmd-critical" />
                  Incident Sites
                </span>
                <span className="font-mono text-[10px] text-cmd-muted">
                  {emergencies.filter((e) => e.status === "Fulfilled").length}/{emergencies.length}
                </span>
              </button>

              {openPanels.missions && (
                <div className="divide-y divide-cmd-border/40 max-h-44 overflow-y-auto">
                  {emergencies.map((em) => (
                    <button
                      key={em.request_id}
                      type="button"
                      onClick={() =>
                        setSelectedEntity({ type: "emergency", id: em.request_id, data: em })
                      }
                      className="w-full text-left px-2.5 py-1.5 hover:bg-cmd-elevated/40 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs text-cmd-text truncate">
                          {em.request_id} · {em.location_name}
                        </span>
                        <PriorityBadge priority={em.priority} />
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[10px] font-mono text-cmd-muted">
                        <span>
                          {em.delivered_quantity}/{em.original_quantity} × {em.resource}
                        </span>
                        <EmergencyStatusBadge status={em.status} />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Collapsible Agent Decisions Panel */}
            <div className="bg-cmd-surface/90 border border-cmd-border/60 rounded-sm flex flex-col flex-1 min-h-[140px]">
              <button
                type="button"
                onClick={() => togglePanel("logs")}
                className="w-full flex items-center justify-between px-2.5 py-2 bg-cmd-elevated/50 text-xs font-semibold hover:bg-cmd-elevated/80 transition-colors shrink-0"
              >
                <span className="inline-flex items-center gap-1.5">
                  {openPanels.logs ? (
                    <ChevronDown className="h-3.5 w-3.5 text-cmd-muted" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-cmd-muted" />
                  )}
                  <Cpu className="h-3.5 w-3.5 text-cmd-accent" />
                  Agent Decisions
                </span>
                <span className="font-mono text-[10px] text-cmd-muted">
                  {logs.length}
                </span>
              </button>

              {openPanels.logs && (
                <div className="divide-y divide-cmd-border/40 overflow-y-auto p-2 space-y-1.5 flex-1">
                  {logs.slice(0, 25).map((log, idx) => (
                    <div key={`${log.tick}-${log.action}-${idx}`} className="pt-1.5 first:pt-0 text-[11px]">
                      <div className="flex items-center justify-between font-mono text-[10px]">
                        <span
                          className={
                            log.action === "ROUTE_REPLANNED"
                              ? "text-cmd-warning font-semibold"
                              : log.action === "MISSION_DELIVERED"
                                ? "text-cmd-success font-semibold"
                                : "text-cmd-accent font-semibold"
                          }
                        >
                          {log.agent}
                        </span>
                        <span className="text-cmd-muted">t={String(log.tick).padStart(3, "0")}</span>
                      </div>
                      <div className="text-cmd-text/90 leading-snug mt-0.5">{log.message}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Emergency Injection Modal */}
      {injectCoords && (
        <InjectEmergencyModal
          coords={injectCoords}
          onClose={() => setInjectCoords(null)}
          onSubmit={injectEmergency}
        />
      )}

      {/* Scenario Switch Modal */}
      {showScenarioModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm border border-cmd-border bg-cmd-surface rounded-sm p-4 space-y-3 text-xs">
            <div className="text-sm font-semibold">Load Disaster Scenario</div>
            <label className="block space-y-1">
              <span className="text-cmd-muted">Preset</span>
              <select
                value={scenarioPick}
                onChange={(e) => setScenarioPick(e.target.value)}
                className="w-full border border-cmd-border bg-cmd-bg px-2.5 py-1.5 rounded-sm"
              >
                {(simState.available_scenarios || []).map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-cmd-muted">Reproducible Seed (optional)</span>
              <input
                type="number"
                placeholder="Default preset seed"
                value={seedPick}
                onChange={(e) => setSeedPick(e.target.value)}
                className="w-full border border-cmd-border bg-cmd-bg px-2.5 py-1.5 rounded-sm font-mono"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowScenarioModal(false)}
                className="px-3 py-1.5 border border-cmd-border bg-cmd-elevated rounded-sm text-cmd-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await generateScenario(scenarioPick, seedPick);
                  setShowScenarioModal(false);
                }}
                className="px-3 py-1.5 bg-cmd-accent text-cmd-bg font-semibold rounded-sm"
              >
                Generate Scenario
              </button>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
}
