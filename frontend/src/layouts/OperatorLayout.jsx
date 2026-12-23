import React, { useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Bot,
  Boxes,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Map,
  Menu,
  MessageSquareText,
  Navigation,
  ShieldAlert,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { useRealOps } from "../context/RealOpsContext";
import { SimulationProvider, useSimulation } from "../context/SimulationContext";
import ErrorBoundary from "../components/ErrorBoundary";

const OPERATOR_NAV = [
  {
    label: "OPERATIONS",
    items: [
      { to: "/operator/command", label: "Command Center", icon: Map },
      { to: "/operator/emergencies", label: "Emergency Management", icon: AlertTriangle },
      { to: "/operator/tracking", label: "Rescue Tracking", icon: Navigation },
      { to: "/operator/resources", label: "Teams & Resources", icon: Boxes },
      { to: "/operator/analytics", label: "Analytics", icon: BarChart3 },
    ],
  },
  {
    label: "AI INTELLIGENCE",
    items: [
      { to: "/operator/classifier", label: "Message Classifier", icon: MessageSquareText },
      { to: "/operator/knowledge", label: "Knowledge Assistant", icon: BookOpen },
    ],
  },
  {
    label: "RESEARCH & TESTING",
    items: [{ to: "/operator/robotics", label: "Robotics Lab", icon: Bot }],
  },
];

function OperatorShell({ children }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const { user, realState, realWsStatus, realNotice, setRealNotice, logout } = useRealOps();
  const { wsStatus: simWsStatus, notice: simNotice, setNotice: setSimNotice } = useSimulation();

  const isRobotics = location.pathname.startsWith("/operator/robotics");
  const activeWsStatus = isRobotics ? simWsStatus : realWsStatus;
  const activeNotice = isRobotics ? simNotice : realNotice;

  const pendingCount = (realState?.emergencies || []).filter(
    (e) => e.status === "Pending"
  ).length;
  const liveTeams = (realState?.teams || []).filter(
    (t) => t.gps_status === "Live"
  ).length;

  const handleLogout = () => {
    logout();
    navigate("/operator/login", { replace: true });
  };

  const renderNav = (onNav = undefined) => (
    <div className="space-y-5">
      {OPERATOR_NAV.map((group) => (
        <div key={group.label}>
          {!collapsed && (
            <div className="px-3 pb-1.5 text-[11px] font-semibold tracking-wider text-cmd-muted/80">
              {group.label}
            </div>
          )}
          <div className="space-y-1">
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={onNav}
                  title={collapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium rounded-sm transition-colors ${
                      isActive
                        ? "bg-cmd-accent/15 text-cmd-accent"
                        : "text-cmd-muted hover:bg-cmd-elevated/70 hover:text-cmd-text"
                    }`
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </NavLink>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-cmd-bg text-cmd-text">
      <aside
        className={`hidden md:flex flex-col border-r border-cmd-border/60 bg-cmd-surface transition-all duration-200 shrink-0 ${
          collapsed ? "w-14" : "w-60"
        }`}
      >
        <div className="flex h-12 items-center justify-between border-b border-cmd-border/60 px-3">
          {!collapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-7 w-7 items-center justify-center rounded-sm bg-cmd-accent/15 text-cmd-accent shrink-0">
                <ShieldAlert className="h-4 w-4" />
              </div>
              <div className="truncate">
                <div className="text-sm font-semibold tracking-tight leading-none">
                  ReliefMatch
                </div>
                <div className="text-[10px] font-medium tracking-wider text-cmd-muted mt-0.5">
                  Operator Console
                </div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="flex h-6 w-6 items-center justify-center rounded-sm bg-cmd-elevated text-cmd-muted hover:text-cmd-text"
          >
            {collapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronLeft className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-2">{renderNav()}</nav>

        {!collapsed && (
          <div className="border-t border-cmd-border/60 px-3 py-2 text-[10px] text-cmd-muted space-y-0.5">
            <div className="font-mono text-cmd-text truncate">
              {user?.display_name || user?.username}
            </div>
            <div>Academic Prototype · Not Certified</div>
          </div>
        )}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 flex w-64 flex-col border-r border-cmd-border bg-cmd-surface">
            <div className="flex h-12 items-center justify-between border-b border-cmd-border px-3">
              <span className="text-sm font-semibold">Operator Console</span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-1 text-cmd-muted hover:text-cmd-text"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3">
              {renderNav(() => setMobileOpen(false))}
            </nav>
          </aside>
        </div>
      )}

      <div className="flex flex-1 flex-col min-w-0 overflow-hidden relative">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-cmd-border/60 bg-cmd-surface px-3.5 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="md:hidden flex h-8 w-8 items-center justify-center rounded-sm bg-cmd-elevated text-cmd-text"
            >
              <Menu className="h-4 w-4" />
            </button>

            <span className="px-2.5 py-1 rounded-sm bg-cmd-elevated border border-cmd-border text-xs font-medium text-cmd-accent truncate">
              {isRobotics ? "Robotics Research Lab (Isolated)" : "Disaster Relief Operations"}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden sm:flex items-center gap-2 text-xs">
              <span className="px-2.5 py-0.5 bg-cmd-bg rounded-sm text-cmd-warning font-medium">
                Pending: <span className="font-mono">{pendingCount}</span>
              </span>
              <span className="px-2.5 py-0.5 bg-cmd-bg rounded-sm text-cmd-success font-medium">
                GPS Live: <span className="font-mono">{liveTeams}</span>
              </span>
            </div>

            <div
              className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-sm text-xs font-mono ${
                activeWsStatus === "connected"
                  ? "bg-cmd-success/10 text-cmd-success"
                  : activeWsStatus === "connecting"
                    ? "bg-cmd-warning/10 text-cmd-warning"
                    : "bg-cmd-elevated text-cmd-muted"
              }`}
            >
              {activeWsStatus === "connected" ? (
                <Wifi className="h-3.5 w-3.5" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" />
              )}
              <span className="uppercase">{activeWsStatus}</span>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-sm border border-cmd-border bg-cmd-bg px-2.5 py-1 text-xs font-medium text-cmd-muted hover:text-cmd-critical hover:border-cmd-critical/50"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </header>

        {activeNotice && (
          <div className="fixed top-12 right-3 z-40 max-w-md flex items-center justify-between gap-3 px-3 py-2 text-xs rounded-sm border border-cmd-border bg-cmd-surface/95 shadow-xl">
            <span
              className={
                (activeNotice.type || activeNotice.tone) === "error"
                  ? "text-cmd-critical"
                  : (activeNotice.type || activeNotice.tone) === "success"
                    ? "text-cmd-success"
                    : "text-cmd-path"
              }
            >
              {activeNotice.message || activeNotice.text}
            </span>
            <button
              type="button"
              onClick={() => (isRobotics ? setSimNotice(null) : setRealNotice(null))}
              className="text-cmd-muted hover:text-cmd-text"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <main className="flex-1 overflow-y-auto p-3">
          <ErrorBoundary resetKey={location.pathname} title="Command View Recovery">
            {children}
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}

export default function OperatorLayout({ children }) {
  const location = useLocation();
  const simEnabled = location.pathname.startsWith("/operator/robotics");

  return (
    <SimulationProvider enabled={simEnabled}>
      <OperatorShell>{children}</OperatorShell>
    </SimulationProvider>
  );
}
