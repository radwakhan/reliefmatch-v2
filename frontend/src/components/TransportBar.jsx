import React from "react";
import { Pause, Play, RotateCcw, ShieldAlert, StepForward } from "lucide-react";
import { useSimulation } from "../context/SimulationContext";

const SPEEDS = [1, 2, 4, 8];

export default function TransportBar({ onOpenScenarioModal }) {
  const {
    simState,
    actionBusy,
    startSim,
    pauseSim,
    stepSim,
    resetSim,
    setSpeed,
    triggerReplanDemo,
  } = useSimulation();

  const running = simState?.running ?? false;
  const speedHz = simState?.speed_hz ?? 2;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 bg-cmd-surface/90 border border-cmd-border/60 px-2.5 py-1.5 rounded-sm shrink-0">
      <div className="flex flex-wrap items-center gap-1.5">
        {running ? (
          <button
            type="button"
            disabled={actionBusy}
            onClick={pauseSim}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-sm bg-cmd-warning/20 text-cmd-warning hover:bg-cmd-warning/30 disabled:opacity-50"
          >
            <Pause className="h-3.5 w-3.5" />
            Pause
          </button>
        ) : (
          <button
            type="button"
            disabled={actionBusy}
            onClick={startSim}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-sm bg-cmd-accent text-cmd-bg hover:bg-cmd-accent/90 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            Start
          </button>
        )}

        <button
          type="button"
          disabled={actionBusy || running}
          onClick={() => stepSim(1)}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-sm bg-cmd-elevated text-cmd-text hover:bg-cmd-elevated/70 disabled:opacity-40"
        >
          <StepForward className="h-3.5 w-3.5" />
          Step
        </button>

        <button
          type="button"
          disabled={actionBusy || running}
          onClick={() => stepSim(5)}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-mono rounded-sm bg-cmd-elevated text-cmd-muted hover:text-cmd-text disabled:opacity-40"
        >
          +5
        </button>

        <button
          type="button"
          disabled={actionBusy}
          onClick={resetSim}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-sm bg-cmd-elevated text-cmd-muted hover:text-cmd-text disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-0.5 bg-cmd-bg rounded-sm px-1.5 py-0.5">
          <span className="text-[10px] font-mono uppercase text-cmd-muted px-1">
            SPD
          </span>
          {SPEEDS.map((sp) => (
            <button
              key={sp}
              type="button"
              onClick={() => setSpeed(sp)}
              className={`px-1.5 py-0.5 text-[11px] font-mono rounded-sm ${
                Math.abs(speedHz - sp) < 0.1
                  ? "bg-cmd-accent/20 text-cmd-accent"
                  : "text-cmd-muted hover:text-cmd-text"
              }`}
            >
              {sp}x
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={actionBusy}
          onClick={triggerReplanDemo}
          title="Place an obstacle ahead of an active robot to demonstrate dynamic A* replanning"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm bg-cmd-warning/15 text-cmd-warning hover:bg-cmd-warning/25 disabled:opacity-50"
        >
          <ShieldAlert className="h-3.5 w-3.5" />
          Replan Demo
        </button>

        {onOpenScenarioModal && (
          <button
            type="button"
            onClick={onOpenScenarioModal}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-sm bg-cmd-elevated text-cmd-text hover:bg-cmd-elevated/70"
          >
            Scenario
          </button>
        )}
      </div>
    </div>
  );
}
