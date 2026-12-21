import React, { useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Bot,
  Boxes,
  ChevronLeft,
  ChevronRight,
  Compass,
  Cpu,
  MapPin,
  Menu,
  MessageSquareText,
  Navigation,
  Radar,
  Radio,
  ShieldAlert,
  Sliders,
  Users,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { useSimulation } from "../context/SimulationContext";
import { useRealOps } from "../context/RealOpsContext";

const REAL_OPS_GROUP = {
  mode: "real",
  label: "REAL OPERATIONS",
  items: [
    { to: "/real/command", label: "Real Ops Center", icon: Compass },
    { to: "/real/report", label: "Report Emergency", icon: MapPin },
    { to: "/real/team", label: "Rescue Team GPS", icon: Navigation },
    { to: "/real/logistics", label: "Teams & Stock", icon: Users },
  ],
};

const SIM_GROUPS = [
  {
    mode: "sim",
    label: "SIM OPERATIONS",
    items: [
      { to: "/", label: "Command Center", icon: Radar },
      { to: "/simulator", label: "Mission Simulator", icon: Sliders },
      { to: "/emergencies", label: "Sim Emergencies", icon: AlertTriangle },
      { to: "/fleet", label: "Robot Fleet", icon: Bot },
    ],
  },
  {
    mode: "sim",
    label: "AI & KNOWLEDGE",
    items: [
      { to: "/agents", label: "Agent Activity", icon: Cpu },
      { to: "/classifier", label: "Classifier", icon: MessageSquareText },
      { to: "/knowledge", label: "Knowledge AI", icon: BookOpen },
    ],
  },
  {
    mode: "sim",
    label: "SIM LOGISTICS",
    items: [
      { to: "/logistics", label: "Sim Stock", icon: Boxes },
      { to: "/analytics", label: "Analytics", icon: BarChart3 },
    ],
  },
];

export default function CommandLayout({ children }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const { simState, wsStatus, notice, setNotice } = useSimulation();
  const { user, realState, realWsStatus, realNotice, setRealNotice } = useRealOps();

  const isRealMode = location.pathname.startsWith("/real");

  const tick = simState?.tick ?? 0;
  const scenario = simState?.scenario_name ?? "Loading...";
  const running = simState?.running ?? false;
  const settled = simState?.settled ?? false;

  const statusLabel = running ? "Active" : settled ? "Complete" : "Standby";
  const statusDot = running
    ? "bg-cmd-success animate-pulse"
    : settled
      ? "bg-cmd-path"
      : "bg-cmd-warning";

  const activeNotice = isRealMode ? realNotice : notice;
  const activeWsStatus = isRealMode
    ? user && ["operator", "rescue_team"].includes(user.role)
      ? realWsStatus
      : "public"
    : wsStatus;

  const realPending = (realState?.emergencies || []).filter(
    (e) => e.status === "Pending"
  ).length;
  const realTeamsLive = (realState?.teams || []).filter(
    (t) => t.gps_status === "Live"
  ).length;

  const renderNavGroups = (onNavigate = undefined) => (
    <>
      <div>
        {!collapsed && (
          <div className="px-2 pb-1 flex items-center justify-between text-[9px] font-mono font-semibold uppercase tracking-widest text-cmd-accent">
            <span>{REAL_OPS_GROUP.label}</span>
            <span className="px-1 py-0.2 bg-cmd-accent/15 rounded-sm text-[8px]">
              LIVE DB
            </span>
          </div>
        )}
        <div className="space-y-0.5">
          {REAL_OPS_GROUP.items.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={onNavigate}
                title={collapsed ? item.label : undefined}
                className={({ isActive }) =>
                  `flex items-center gap-2 px-2 py-1.5 text-xs font-medium rounded-sm transition-colors ${
                    isActive
                      ? "bg-cmd-accent/15 text-cmd-accent"
                      : "text-cmd-muted hover:bg-cmd-elevated/70 hover:text-cmd-text"
                  }`
                }
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </NavLink>
            );
          })}
        </div>
      </div>

      <div className="border-t border-cmd-border/40 pt-2.5 space-y-3">
        {SIM_GROUPS.map((group) => (
          <div key={group.label}>
            {!collapsed && (
              <div className="px-2 pb-1 flex items-center justify-between text-[9px] font-mono font-semibold uppercase tracking-widest text-cmd-muted/70">
                <span>{group.label}</span>
                {group.label === "SIM OPERATIONS" && (
                  <span className="px-1 bg-cmd-elevated rounded-sm text-[8px] text-cmd-path">
                    SIM
                  </span>
                )}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === "/"}
                    onClick={onNavigate}
                    title={collapsed ? item.label : undefined}
                    className={({ isActive }) =>
                      `flex items-center gap-2 px-2 py-1.5 text-xs font-medium rounded-sm transition-colors ${
                        isActive
                          ? "bg-cmd-path/15 text-cmd-path"
                          : "text-cmd-muted hover:bg-cmd-elevated/70 hover:text-cmd-text"
                      }`
                    }
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </>
  );

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-cmd-bg text-cmd-text">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden md:flex flex-col border-r border-cmd-border/60 bg-cmd-surface transition-all duration-200 shrink-0 ${
          collapsed ? "w-14" : "w-52"
        }`}
      >
        <div className="flex h-11 items-center justify-between border-b border-cmd-border/60 px-2.5">
          {!collapsed && (
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex h-6 w-6 items-center justify-center rounded-sm bg-cmd-accent/15 text-cmd-accent shrink-0">
                <ShieldAlert className="h-3.5 w-3.5" />
              </div>
              <div className="truncate">
                <div className="text-xs font-semibold tracking-tight leading-none">
                  ReliefMatch
                </div>
                <div className="text-[9px] font-mono uppercase tracking-widest text-cmd-muted mt-0.5">
                  DUAL COMMAND
                </div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="flex h-6 w-6 items-center justify-center rounded-sm bg-cmd-elevated text-cmd-muted hover:text-cmd-text transition-colors"
          >
            {collapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronLeft className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-2.5 px-1.5 space-y-3">
          {renderNavGroups()}
        </nav>

        {!collapsed && (
          <div className="border-t border-cmd-border/60 px-2.5 py-2 text-[10px] text-cmd-muted/80 space-y-0.5">
            <div className="flex items-center justify-between font-mono">
              <span>{isRealMode ? "SQLITE + OSRM" : "24×16 SECTOR"}</span>
              <span className={isRealMode ? "text-cmd-accent" : "text-cmd-path"}>
                {isRealMode ? "REAL OPS" : "A* SIM"}
              </span>
            </div>
            <div className="text-[9px] text-cmd-muted/70">
              Academic Prototype · Non-Certified
            </div>
          </div>
        )}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 flex w-64 flex-col border-r border-cmd-border bg-cmd-surface">
            <div className="flex h-12 items-center justify-between border-b border-cmd-border px-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-cmd-accent" />
                <span className="text-sm font-semibold">ReliefMatch</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-1 text-cmd-muted hover:text-cmd-text"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-2.5 space-y-3">
              {renderNavGroups(() => setMobileOpen(false))}
            </nav>
            <div className="border-t border-cmd-border px-3 py-2 text-[10px] text-cmd-muted">
              Academic Prototype · Not a certified emergency dispatch service.
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden relative">
        {/* Compact Top Bar */}
        <header className="flex h-11 shrink-0 items-center justify-between border-b border-cmd-border/60 bg-cmd-surface px-2.5 sm:px-3.5 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="md:hidden flex h-7 w-7 items-center justify-center rounded-sm bg-cmd-elevated text-cmd-text"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* Explicit Mode Switcher */}
            <div className="flex items-center rounded-sm border border-cmd-border bg-cmd-bg p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => navigate("/real/command")}
                className={`px-2 py-0.5 text-[11px] font-medium rounded-sm transition-colors ${
                  isRealMode
                    ? "bg-cmd-accent text-cmd-bg font-semibold"
                    : "text-cmd-muted hover:text-cmd-text"
                }`}
              >
                Real Ops
              </button>
              <button
                type="button"
                onClick={() => navigate("/")}
                className={`px-2 py-0.5 text-[11px] font-medium rounded-sm transition-colors ${
                  !isRealMode
                    ? "bg-cmd-path text-cmd-bg font-semibold"
                    : "text-cmd-muted hover:text-cmd-text"
                }`}
              >
                Robotics Sim
              </button>
            </div>

            {isRealMode ? (
              <div className="hidden sm:flex items-center gap-2 text-xs min-w-0">
                <span className="px-2 py-0.5 rounded-sm bg-cmd-accent/10 border border-cmd-accent/30 text-cmd-accent text-[11px] font-mono">
                  ACADEMIC PROTOTYPE · REAL DATA
                </span>
                {user && (
                  <span className="text-[11px] text-cmd-muted truncate font-mono">
                    {user.username} ({user.role})
                  </span>
                )}
              </div>
            ) : (
              <div className="hidden sm:flex items-center gap-2 min-w-0">
                <span className="text-[10px] font-mono uppercase tracking-wider text-cmd-muted">
                  SCENARIO
                </span>
                <span className="px-2 py-0.5 text-xs font-medium bg-cmd-elevated rounded-sm text-cmd-text truncate">
                  {scenario}
                </span>
                <span className="hidden lg:inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium bg-cmd-bg rounded-sm">
                  <span className={`h-2 w-2 rounded-full ${statusDot}`} />
                  {statusLabel}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isRealMode ? (
              <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono">
                {realState && (
                  <>
                    <span className="px-2 py-0.5 bg-cmd-bg rounded-sm text-cmd-warning">
                      PENDING {realPending}
                    </span>
                    <span className="px-2 py-0.5 bg-cmd-bg rounded-sm text-cmd-success">
                      GPS LIVE {realTeamsLive}
                    </span>
                  </>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 px-2 py-0.5 bg-cmd-bg rounded-sm text-xs font-mono tabular-nums">
                <Activity className="h-3 w-3 text-cmd-accent" />
                <span className="text-cmd-muted">TICK</span>
                <span className="font-semibold text-cmd-text">
                  {String(tick).padStart(4, "0")}
                </span>
              </div>
            )}

            <div
              className={`flex items-center gap-1 px-2 py-0.5 rounded-sm text-[10px] font-mono ${
                activeWsStatus === "connected"
                  ? "bg-cmd-success/10 text-cmd-success"
                  : activeWsStatus === "connecting"
                    ? "bg-cmd-warning/10 text-cmd-warning"
                    : activeWsStatus === "public"
                      ? "bg-cmd-elevated text-cmd-muted"
                      : "bg-cmd-critical/10 text-cmd-critical"
              }`}
            >
              {activeWsStatus === "connected" ? (
                <Wifi className="h-3 w-3" />
              ) : activeWsStatus === "public" ? (
                <Radio className="h-3 w-3" />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              <span className="uppercase">{activeWsStatus}</span>
            </div>
          </div>
        </header>

        {/* Non-blocking Floating Notification Toast */}
        {activeNotice && (
          <div
            className={`fixed top-12 right-3 z-40 max-w-md flex items-center justify-between gap-3 px-3 py-2 text-xs rounded-sm border shadow-xl backdrop-blur-sm ${
              (activeNotice.type || activeNotice.tone) === "error"
                ? "bg-cmd-surface/95 border-cmd-critical/60 text-cmd-critical"
                : (activeNotice.type || activeNotice.tone) === "success"
                  ? "bg-cmd-surface/95 border-cmd-success/60 text-cmd-success"
                  : "bg-cmd-surface/95 border-cmd-path/60 text-cmd-path"
            }`}
          >
            <span className="leading-snug">
              {activeNotice.message || activeNotice.text}
            </span>
            <button
              type="button"
              onClick={() => (isRealMode ? setRealNotice(null) : setNotice(null))}
              className="p-0.5 opacity-75 hover:opacity-100 shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <main className="flex-1 overflow-y-auto p-2.5">{children}</main>
      </div>
    </div>
  );
}
