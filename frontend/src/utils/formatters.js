import {
  Bot,
  CheckCircle2,
  ClipboardCheck,
  PackageCheck,
  Truck,
} from "lucide-react";

export const PRIORITY_META = {
  Critical: {
    color: "#FF4D4F",
    bg: "bg-cmd-critical/15",
    text: "text-cmd-critical",
    border: "border-cmd-critical/40",
  },
  High: {
    color: "#F59E0B",
    bg: "bg-cmd-warning/15",
    text: "text-cmd-warning",
    border: "border-cmd-warning/40",
  },
  Medium: {
    color: "#38BDF8",
    bg: "bg-cmd-path/15",
    text: "text-cmd-path",
    border: "border-cmd-path/40",
  },
  Low: {
    color: "#10B981",
    bg: "bg-cmd-success/15",
    text: "text-cmd-success",
    border: "border-cmd-success/40",
  },
};

export const ROBOT_STATUS_META = {
  IDLE: {
    label: "Standby at Depot",
    short: "Standby",
    stage: 0,
    bg: "bg-slate-700/25",
    text: "text-cmd-muted",
    border: "border-cmd-border/70",
  },
  EN_ROUTE_PICKUP: {
    label: "Collecting Supplies",
    short: "Collecting",
    stage: 2,
    bg: "bg-cmd-path/15",
    text: "text-cmd-path",
    border: "border-cmd-path/40",
  },
  EN_ROUTE_DELIVERY: {
    label: "Delivering Supplies",
    short: "Delivering",
    stage: 3,
    bg: "bg-cmd-accent/15",
    text: "text-cmd-accent",
    border: "border-cmd-accent/40",
  },
  DELIVERING: {
    label: "Unloading Aid",
    short: "Unloading",
    stage: 3,
    bg: "bg-cmd-success/15",
    text: "text-cmd-success",
    border: "border-cmd-success/40",
  },
  RETURNING: {
    label: "Returning to Base",
    short: "Returning",
    stage: 4,
    bg: "bg-slate-600/20",
    text: "text-slate-300",
    border: "border-slate-500/40",
  },
  CHARGING: {
    label: "Recharging Battery",
    short: "Charging",
    stage: 0,
    bg: "bg-cmd-warning/15",
    text: "text-cmd-warning",
    border: "border-cmd-warning/40",
  },
  BLOCKED: {
    label: "Route Blocked",
    short: "Blocked",
    stage: 1,
    bg: "bg-cmd-critical/15",
    text: "text-cmd-critical",
    border: "border-cmd-critical/40",
  },
};

export const MISSION_STAGES = [
  { key: "Assigned", label: "Assigned", icon: ClipboardCheck },
  { key: "Collecting", label: "Collecting Supplies", icon: PackageCheck },
  { key: "Delivering", label: "Delivering", icon: Truck },
  { key: "Completed", label: "Completed", icon: CheckCircle2 },
];

export const ROBOT_COLORS = {
  "Swift Scout": "#38BDF8",
  "Heavy Carrier": "#F59E0B",
  "Amphibious Rescue Robot": "#00C2A8",
};

export function formatCoord(pos) {
  if (!Array.isArray(pos) || pos.length < 2) return "(--, --)";
  return `(${String(pos[0]).padStart(2, "0")}, ${String(pos[1]).padStart(2, "0")})`;
}

export function humanRobotStatus(status) {
  return ROBOT_STATUS_META[status]?.label || status;
}

export function getMissionStageIndex(mission, robot) {
  if (mission) {
    if (mission.status === "DELIVERED") return 4;
    if (mission.picked_up || robot?.status === "EN_ROUTE_DELIVERY" || robot?.status === "DELIVERING") {
      return 3;
    }
    if (mission.status === "ASSIGNED" || robot?.status === "EN_ROUTE_PICKUP") {
      return 2;
    }
    return 1;
  }
  if (robot) {
    return ROBOT_STATUS_META[robot.status]?.stage || 0;
  }
  return 0;
}

export function describeRobotActivity(bot, missions = [], emergencies = []) {
  const mission = bot.mission_id
    ? missions.find((m) => m.id === bot.mission_id)
    : null;
  const emergency = mission
    ? emergencies.find((e) => e.request_id === mission.request_id)
    : null;

  if (bot.status === "IDLE") {
    return `On standby at ${bot.home_base_id} awaiting high-priority dispatch.`;
  }
  if (bot.status === "CHARGING") {
    return `Recharging at depot (${bot.battery.toFixed(0)}%) before next mission.`;
  }
  if (bot.status === "RETURNING") {
    return `Completed delivery; returning to ${bot.home_base_id} for recharge and restock.`;
  }
  if (bot.status === "BLOCKED") {
    return mission
      ? `Path to ${mission.request_id} blocked; holding safely (${bot.cargo_quantity} units onboard).`
      : "Navigation blocked by obstacle; awaiting clear corridor.";
  }
  if (bot.status === "EN_ROUTE_PICKUP" && mission) {
    const prio = emergency ? `${emergency.priority} ` : "";
    const loc = emergency ? emergency.location_name : mission.request_id;
    return `Heading to depot to collect ${mission.quantity}× ${mission.resource} for ${prio}${loc}.`;
  }
  if (bot.status === "EN_ROUTE_DELIVERY" && mission) {
    const loc = emergency ? emergency.location_name : mission.request_id;
    return `Delivering ${bot.cargo_quantity}× ${mission.resource} to ${loc} (${mission.priority} priority).`;
  }
  if (bot.status === "DELIVERING" && mission) {
    const loc = emergency ? emergency.location_name : mission.request_id;
    return `Unloading ${bot.cargo_quantity}× ${mission.resource} at ${loc} shelter.`;
  }
  return humanRobotStatus(bot.status);
}
