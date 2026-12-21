import React from "react";
import {
  MISSION_STAGES,
  PRIORITY_META,
  ROBOT_STATUS_META,
  getMissionStageIndex,
} from "../utils/formatters";

export function PriorityBadge({ priority }) {
  const meta = PRIORITY_META[priority] || {
    bg: "bg-slate-700/30",
    text: "text-cmd-muted",
    border: "border-cmd-border",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider border rounded-sm ${meta.bg} ${meta.text} ${meta.border}`}
    >
      <span
        className="w-1.5 h-1.5 rounded-full"
        style={{ backgroundColor: meta.color || "#94A3B8" }}
      />
      {priority}
    </span>
  );
}

export function RobotStatusBadge({ status, compact = false }) {
  const meta = ROBOT_STATUS_META[status] || ROBOT_STATUS_META.IDLE;
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium border rounded-sm ${meta.bg} ${meta.text} ${meta.border}`}
    >
      {compact ? meta.short : meta.label}
    </span>
  );
}

export function EmergencyStatusBadge({ status }) {
  const map = {
    Fulfilled: "bg-cmd-success/15 text-cmd-success border-cmd-success/40",
    "In Progress": "bg-cmd-accent/15 text-cmd-accent border-cmd-accent/40",
    "Partially Delivered": "bg-cmd-warning/15 text-cmd-warning border-cmd-warning/40",
    Unreachable: "bg-cmd-critical/15 text-cmd-critical border-cmd-critical/40",
    Pending: "bg-slate-700/30 text-cmd-muted border-cmd-border",
  };
  const cls = map[status] || map.Pending;
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium border rounded-sm ${cls}`}
    >
      {status}
    </span>
  );
}

export function MissionProgressBar({ mission, robot }) {
  const stageIdx = getMissionStageIndex(mission, robot);
  return (
    <div className="grid grid-cols-4 gap-1">
      {MISSION_STAGES.map((stage, i) => {
        const stepNum = i + 1;
        const done = stageIdx >= stepNum;
        const active = stageIdx === stepNum && stageIdx < 4;
        return (
          <div key={stage.key} className="space-y-1">
            <div
              className={`h-1 rounded-full transition-colors ${
                done
                  ? active
                    ? "bg-cmd-accent animate-pulse"
                    : "bg-cmd-success"
                  : "bg-cmd-bg"
              }`}
            />
            <div
              className={`text-[9px] font-mono truncate ${
                done ? "text-cmd-text" : "text-cmd-muted/60"
              }`}
            >
              {stage.label}
            </div>
          </div>
        );
      })}
    </div>
  );
}
