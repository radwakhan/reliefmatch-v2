import React, { useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { Menu, ShieldAlert, X } from "lucide-react";
import { useRealOps } from "../context/RealOpsContext";
import ErrorBoundary from "../components/ErrorBoundary";

export default function PublicLayout({ children }) {
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const { realNotice, setRealNotice } = useRealOps();

  const navItems = [
    { to: "/", label: "Home", end: true },
    { to: "/report", label: "Report Emergency" },
    { to: "/track", label: "Track Request" },
    { to: "/team/login", label: "Rescue Team" },
    { to: "/operator/login", label: "Operator" },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-cmd-bg text-cmd-text">
      <header className="sticky top-0 z-30 border-b border-cmd-border/60 bg-cmd-surface/95 backdrop-blur-sm">
        <div className="mx-auto max-w-6xl px-4 h-14 flex items-center justify-between gap-3">
          <Link to="/" className="flex items-center gap-2.5 shrink-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-sm bg-cmd-accent/15 text-cmd-accent border border-cmd-accent/30">
              <ShieldAlert className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight leading-none">
                ReliefMatch
              </div>
              <div className="text-[10px] text-cmd-muted mt-0.5">
                Disaster Relief Coordination
              </div>
            </div>
          </Link>

          <nav className="hidden md:flex items-center gap-1.5">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `px-3 py-1.5 rounded-sm text-[13px] font-medium transition-colors ${
                    isActive
                      ? "bg-cmd-accent/15 text-cmd-accent"
                      : "text-cmd-muted hover:text-cmd-text hover:bg-cmd-elevated/70"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <Link
              to="/report"
              className="hidden sm:inline-flex items-center px-3.5 py-2 rounded-sm bg-cmd-critical text-white text-xs font-semibold hover:opacity-90"
            >
              Report Emergency
            </Link>
            <button
              type="button"
              aria-label="Toggle menu"
              onClick={() => setMenuOpen((v) => !v)}
              className="md:hidden p-2 rounded-sm border border-cmd-border bg-cmd-elevated text-cmd-text"
            >
              {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {menuOpen && (
          <div className="md:hidden border-t border-cmd-border/60 bg-cmd-surface px-4 py-2.5 space-y-1">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setMenuOpen(false)}
                className={({ isActive }) =>
                  `block px-3 py-2.5 rounded-sm text-sm font-medium ${
                    isActive
                      ? "bg-cmd-accent/15 text-cmd-accent"
                      : "text-cmd-muted hover:bg-cmd-elevated"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </div>
        )}
      </header>

      {realNotice && (
        <div className="fixed top-16 right-4 z-40 max-w-sm flex items-center justify-between gap-3 px-3 py-2 text-xs rounded-sm border border-cmd-border bg-cmd-surface shadow-xl">
          <span
            className={
              realNotice.tone === "error"
                ? "text-cmd-critical"
                : realNotice.tone === "success"
                  ? "text-cmd-success"
                  : "text-cmd-path"
            }
          >
            {realNotice.text}
          </span>
          <button
            type="button"
            onClick={() => setRealNotice(null)}
            className="text-cmd-muted hover:text-cmd-text"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-6">
        <ErrorBoundary resetKey={location.pathname} title="Page Recovery">
          {children}
        </ErrorBoundary>
      </main>

      <footer className="border-t border-cmd-border/60 bg-cmd-surface py-4 px-4 text-xs text-cmd-muted">
        <div className="mx-auto max-w-6xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
          <span>
            <strong className="text-cmd-text">Academic Prototype Notice:</strong> ReliefMatch is an academic software coordination prototype, not a certified emergency service.
          </span>
          <span>For life-threatening emergencies, always call local emergency services first.</span>
        </div>
      </footer>
    </div>
  );
}
