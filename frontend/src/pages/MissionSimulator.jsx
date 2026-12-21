import React, { useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Grid,
  MapPin,
  PlayCircle,
  Route,
  ShieldAlert,
  Sliders,
} from "lucide-react";
import OperationsMap from "../components/OperationsMap";
import TacticalMap from "../components/TacticalMap";
import TransportBar from "../components/TransportBar";
import InjectEmergencyModal from "../components/InjectEmergencyModal";
import { MissionProgressBar, RobotStatusBadge } from "../components/StatusBadge";
import { useSimulation } from "../context/SimulationContext";
import { describeRobotActivity, formatCoord } from "../utils/formatters";
import { gridToLngLat } from "../utils/geoProjection";

export default function MissionSimulator() {
  const {
    simState,
    actionBusy,
    showNotice,
    generateScenario,
    addObstacle,
    removeObstacle,
    injectEmergency,
    triggerReplanDemo,
  } = useSimulation();

  const [mapMode, setMapMode] = useState("operations"); // "operations" | "technical"
  const [scenarioName, setScenarioName] = useState(
    simState?.scenario_name || "Urban Earthquake"
  );
  const [seed, setSeed] = useState("202");
  const [activeTool, setActiveTool] = useState("add_obstacle");
  const [selectedEntity, setSelectedEntity] = useState(null);
  const [selectedRobotId, setSelectedRobotId] = useState("R-01");
  const [injectCoords, setInjectCoords] = useState(null);

  if (!simState) return null;

  const fleet = simState.fleet || [];
  const missions = simState.missions || [];
  const emergencies = simState.grid?.emergencies || [];
  const selectedRobot =
    fleet.find((r) => r.id === selectedRobotId) || fleet[0] || null;
  const activeMission = selectedRobot?.mission_id
    ? missions.find((m) => m.id === selectedRobot.mission_id)
    : null;

  const handleCellAction = async (tool, x, y) => {
    if (tool === "add_obstacle") await addObstacle(x, y);
    else if (tool === "remove_obstacle") await removeObstacle(x, y);
    else if (tool === "inject_emergency") setInjectCoords({ x, y });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      className="flex flex-col gap-2 lg:h-[calc(100vh-4rem)] lg:overflow-hidden"
    >
      {/* Scenario Builder, Map Mode Toggle & Dynamic Controls Header */}
      <div className="border border-cmd-border/60 bg-cmd-surface px-3 py-1.5 rounded-sm flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 pr-2 border-r border-cmd-border/60">
            <Sliders className="h-3.5 w-3.5 text-cmd-accent" />
            <span className="font-semibold">Mission Simulator</span>
          </div>

          <select
            value={scenarioName}
            onChange={(e) => setScenarioName(e.target.value)}
            className="border border-cmd-border/70 bg-cmd-bg px-2 py-1 rounded-sm text-cmd-text text-xs"
          >
            {(simState.available_scenarios || [
              "Flash Flood",
              "Urban Earthquake",
              "Cyclone",
            ]).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>

          <input
            type="number"
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
            placeholder="Seed"
            className="w-20 border border-cmd-border/70 bg-cmd-bg px-2 py-1 rounded-sm font-mono text-cmd-text text-xs"
          />

          <button
            type="button"
            disabled={actionBusy}
            onClick={() => generateScenario(scenarioName, seed)}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-cmd-accent text-cmd-bg font-semibold rounded-sm hover:bg-cmd-accent/90 disabled:opacity-50 text-xs"
          >
            <PlayCircle className="h-3.5 w-3.5" />
            Generate
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <div className="inline-flex bg-cmd-bg border border-cmd-border/70 rounded-sm p-0.5">
            <button
              type="button"
              onClick={() => setMapMode("operations")}
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-sm ${
                mapMode === "operations"
                  ? "bg-cmd-accent text-cmd-bg font-semibold"
                  : "text-cmd-muted hover:text-cmd-text"
              }`}
            >
              <MapPin className="h-3 w-3" />
              Operations Map
            </button>
            <button
              type="button"
              onClick={() => setMapMode("technical")}
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-sm ${
                mapMode === "technical"
                  ? "bg-cmd-accent text-cmd-bg font-semibold"
                  : "text-cmd-muted hover:text-cmd-text"
              }`}
            >
              <Grid className="h-3 w-3" />
              Technical Grid
            </button>
          </div>

          <button
            type="button"
            onClick={() => setInjectCoords({ x: 10, y: 6 })}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-cmd-critical/15 text-cmd-critical rounded-sm hover:bg-cmd-critical/25"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            Inject Emergency
          </button>
          <button
            type="button"
            disabled={actionBusy}
            onClick={triggerReplanDemo}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-cmd-warning/15 text-cmd-warning rounded-sm hover:bg-cmd-warning/25 disabled:opacity-50"
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Block Route (Replan Demo)
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 flex-1 min-h-0">
        <div className="lg:col-span-9 flex flex-col gap-2 min-h-[380px] lg:min-h-0">
          <TransportBar />
          {mapMode === "operations" ? (
            <OperationsMap
              simState={simState}
              activeTool={activeTool}
              onToolChange={setActiveTool}
              selectedEntity={selectedEntity}
              onSelectEntity={(ent) => {
                setSelectedEntity(ent);
                if (ent?.type === "robot") setSelectedRobotId(ent.id);
              }}
              onCellAction={handleCellAction}
              onInvalidAction={(msg) => showNotice("error", msg)}
              onSwitchToTechnical={() => setMapMode("technical")}
              className="flex-1 min-h-0"
            />
          ) : (
            <TacticalMap
              simState={simState}
              activeTool={activeTool}
              onToolChange={setActiveTool}
              selectedEntity={selectedEntity}
              onSelectEntity={(ent) => {
                setSelectedEntity(ent);
                if (ent?.type === "robot") setSelectedRobotId(ent.id);
              }}
              onCellAction={handleCellAction}
              onInvalidAction={(msg) => showNotice("error", msg)}
              className="flex-1 min-h-0"
            />
          )}
        </div>

        {/* Route & Mission Inspector */}
        <div className="lg:col-span-3 flex flex-col gap-2 min-h-0 overflow-y-auto pr-0.5">
          <div className="border border-cmd-border/60 bg-cmd-surface rounded-sm p-2.5 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Route className="h-3.5 w-3.5 text-cmd-path" />
                Route Inspector
              </div>
              <select
                value={selectedRobot?.id || ""}
                onChange={(e) => setSelectedRobotId(e.target.value)}
                className="border border-cmd-border/70 bg-cmd-bg px-1.5 py-0.5 text-[11px] font-mono rounded-sm"
              >
                {fleet.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} · {r.robot_type}
                  </option>
                ))}
              </select>
            </div>

            {selectedRobot && (
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] text-cmd-muted">
                    {formatCoord(selectedRobot.pos)} · {selectedRobot.battery}%
                  </span>
                  <RobotStatusBadge status={selectedRobot.status} compact />
                </div>

                <div className="font-mono text-[10px] text-cmd-path">
                  {(() => {
                    const [lng, lat] = gridToLngLat(
                      selectedRobot.pos[0],
                      selectedRobot.pos[1]
                    );
                    return `Sim Geo: ${lat.toFixed(4)}°N, ${lng.toFixed(4)}°E`;
                  })()}
                </div>

                <div className="text-[11px] text-cmd-text/90 bg-cmd-bg/80 p-2 rounded-sm">
                  {describeRobotActivity(selectedRobot, missions, emergencies)}
                </div>

                {activeMission && (
                  <MissionProgressBar mission={activeMission} robot={selectedRobot} />
                )}

                <div className="grid grid-cols-3 gap-1.5 text-center font-mono text-[11px]">
                  <div className="bg-cmd-bg p-1.5 rounded-sm">
                    <div className="text-[9px] text-cmd-muted">DIST</div>
                    <div className="text-cmd-text font-semibold">{selectedRobot.distance_traveled}</div>
                  </div>
                  <div className="bg-cmd-bg p-1.5 rounded-sm">
                    <div className="text-[9px] text-cmd-muted">REPLANS</div>
                    <div className="text-cmd-warning font-semibold">{selectedRobot.replans_count}</div>
                  </div>
                  <div className="bg-cmd-bg p-1.5 rounded-sm">
                    <div className="text-[9px] text-cmd-muted">CARGO</div>
                    <div className="text-cmd-accent font-semibold">
                      {selectedRobot.cargo_quantity}/{selectedRobot.max_capacity}
                    </div>
                  </div>
                </div>

                <div className="bg-cmd-bg p-2 rounded-sm font-mono text-[10px] max-h-24 overflow-y-auto">
                  <div className="text-cmd-muted mb-1">
                    Planned A* Route ({selectedRobot.planned_route?.length || 0} nodes):
                  </div>
                  {selectedRobot.planned_route?.length ? (
                    <div className="text-cmd-path break-words">
                      {selectedRobot.planned_route.map((p) => formatCoord(p)).join(" → ")}
                    </div>
                  ) : (
                    <div className="text-cmd-muted/70">No active path.</div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="border border-cmd-border/60 bg-cmd-surface rounded-sm flex-1 flex flex-col min-h-[150px]">
            <div className="border-b border-cmd-border/60 bg-cmd-elevated/60 px-2.5 py-1.5 text-xs font-semibold flex justify-between shrink-0">
              <span>Mission Progress</span>
              <span className="font-mono text-[10px] text-cmd-muted">{missions.length}</span>
            </div>
            <div className="divide-y divide-cmd-border/40 overflow-y-auto text-xs flex-1">
              {missions.length === 0 ? (
                <div className="p-3 text-cmd-muted">
                  Start or step the simulation to assign rescue missions.
                </div>
              ) : (
                missions.map((m) => (
                  <div key={m.id} className="px-2.5 py-2 space-y-0.5">
                    <div className="flex justify-between font-mono text-[11px]">
                      <span className="text-cmd-text font-semibold">
                        {m.id} · {m.robot_id} → {m.request_id}
                      </span>
                      <span
                        className={
                          m.status === "DELIVERED"
                            ? "text-cmd-success"
                            : m.status === "FAILED"
                              ? "text-cmd-critical"
                              : "text-cmd-accent"
                        }
                      >
                        {m.status === "DELIVERED"
                          ? "Completed"
                          : m.status === "IN_TRANSIT"
                            ? "Delivering"
                            : m.status === "ASSIGNED"
                              ? "Collecting"
                              : m.status}
                      </span>
                    </div>
                    <div className="text-[10px] text-cmd-muted font-mono">
                      {m.quantity}× {m.resource} · Cost {m.route_cost} · Replans {m.replans}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {injectCoords && (
        <InjectEmergencyModal
          coords={injectCoords}
          onClose={() => setInjectCoords(null)}
          onSubmit={injectEmergency}
        />
      )}
    </motion.div>
  );
}
