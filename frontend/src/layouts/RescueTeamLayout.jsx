import React from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { LogOut, ShieldAlert, Wifi, WifiOff, X } from "lucide-react";
import { useRealOps } from "../context/RealOpsContext";
import ErrorBoundary from "../components/ErrorBoundary";

export default function RescueTeamLayout({ children }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, realWsStatus, logout, realNotice, setRealNotice } = useRealOps();

  const handleLogout = () => {
    logout();
    navigate("/team/login", { replace: true });
  };

  return (
    <div className="min-h-screen flex flex-col bg-cmd-bg text-cmd-text">
      <header className="sticky top-0 z-30 border-b border-cmd-border/70 bg-cmd-surface px-3.5 py-2.5">
        <div className="mx-auto max-w-5xl flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              to="/"
              className="flex h-7 w-7 items-center justify-center rounded-sm bg-cmd-accent/15 text-cmd-accent shrink-0"
            >
              <ShieldAlert className="h-4 w-4" />
            </Link>
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">
                ReliefMatch · Field Rescue Unit
              </div>
              <div className="text-[10px] font-mono text-cmd-muted truncate">
                {user?.display_name || user?.username}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-[10px] font-mono ${
                realWsStatus === "connected"
                  ? "bg-cmd-success/10 text-cmd-success"
                  : "bg-cmd-warning/10 text-cmd-warning"
              }`}
            >
              {realWsStatus === "connected" ? (
                <Wifi className="h-3 w-3" />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              <span className="uppercase">{realWsStatus}</span>
            </span>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 rounded-sm border border-cmd-border bg-cmd-elevated px-2.5 py-1 text-[11px] font-medium text-cmd-text hover:border-cmd-critical hover:text-cmd-critical"
            >
              <LogOut className="h-3 w-3" />
              <span>Logout</span>
            </button>
          </div>
        </div>
      </header>

      {realNotice && (
        <div className="fixed top-14 right-3 z-40 max-w-sm flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-sm border border-cmd-border bg-cmd-surface shadow-xl">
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

      <main className="flex-1 mx-auto w-full max-w-5xl p-3">
        <ErrorBoundary resetKey={location.pathname} title="Rescue Portal Recovery">
          {children}
        </ErrorBoundary>
      </main>
    </div>
  );
}
