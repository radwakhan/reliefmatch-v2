import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Lock, Navigation, ShieldAlert } from "lucide-react";
import { useRealOps } from "../context/RealOpsContext";

export default function AuthLogin({ expectedRole = "operator" }) {
  const navigate = useNavigate();
  const { user, login, logout, authLoading } = useRealOps();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);

  const isTeamPortal = expectedRole === "rescue_team";

  useEffect(() => {
    if (!user) return;
    if (user.role === "operator" && expectedRole === "operator") {
      navigate("/operator/command", { replace: true });
    } else if (
      (user.role === "rescue_team" || user.role === "operator") &&
      expectedRole === "rescue_team"
    ) {
      navigate("/team", { replace: true });
    }
  }, [user, expectedRole, navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const signedIn = await login(username.trim(), password);
      if (expectedRole === "operator" && signedIn.role !== "operator") {
        setError(
          `Signed in as '${signedIn.role}', which cannot access Operator Command.`
        );
        return;
      }
      if (
        expectedRole === "rescue_team" &&
        !["rescue_team", "operator"].includes(signedIn.role)
      ) {
        setError(
          `Signed in as '${signedIn.role}', which cannot access Rescue Team GPS Portal.`
        );
        return;
      }
      navigate(expectedRole === "operator" ? "/operator/command" : "/team", {
        replace: true,
      });
    } catch (err) {
      setError(err.message || "Invalid username or password.");
    }
  };

  return (
    <div className="mx-auto max-w-md py-6 space-y-4">
      <div className="rounded-sm border border-cmd-border/70 bg-cmd-surface p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-sm bg-cmd-accent/15 text-cmd-accent">
            {isTeamPortal ? (
              <Navigation className="h-4 w-4" />
            ) : (
              <Lock className="h-4 w-4" />
            )}
          </div>
          <div>
            <h1 className="text-base font-semibold text-cmd-text">
              {isTeamPortal ? "Rescue Team Login" : "Operator Command Login"}
            </h1>
            <p className="text-xs text-cmd-muted">
              {isTeamPortal
                ? "Sign in with your assigned field unit credentials."
                : "Sign in with authorized relief coordinator credentials."}
            </p>
          </div>
        </div>

        {user && user.role !== expectedRole && (
          <div className="rounded-sm border border-cmd-warning/40 bg-cmd-warning/10 p-3 text-xs space-y-2">
            <div className="text-cmd-warning">
              Currently signed in as <strong>{user.username}</strong> ({user.role}).
            </div>
            <button
              type="button"
              onClick={logout}
              className="rounded-sm border border-cmd-border bg-cmd-bg px-2.5 py-1 text-[11px] text-cmd-text hover:border-cmd-accent"
            >
              Sign out to switch account
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-sm border border-cmd-critical/50 bg-cmd-critical/10 px-3 py-2 text-xs text-cmd-critical">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="block text-[11px] font-mono text-cmd-muted mb-1">
              USERNAME
            </label>
            <input
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-2 text-sm text-cmd-text focus:border-cmd-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono text-cmd-muted mb-1">
              PASSWORD
            </label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-2 text-sm text-cmd-text focus:border-cmd-accent focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={authLoading}
            className="w-full rounded-sm bg-cmd-accent px-4 py-2 text-xs font-semibold text-cmd-bg hover:opacity-90 disabled:opacity-50"
          >
            {authLoading
              ? "Authenticating..."
              : isTeamPortal
                ? "Sign In to Rescue Portal"
                : "Sign In to Command Center"}
          </button>
        </form>

        <div className="pt-3 border-t border-cmd-border/60 flex items-center justify-between text-xs text-cmd-muted">
          <Link to="/" className="hover:text-cmd-text">
            ← Public Home
          </Link>
          <Link
            to={isTeamPortal ? "/operator/login" : "/team/login"}
            className="text-cmd-accent hover:underline"
          >
            {isTeamPortal ? "Operator Login" : "Rescue Team Login"}
          </Link>
        </div>
      </div>

      <div className="rounded-sm border border-cmd-border/50 bg-cmd-surface/70 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-cmd-muted">
        <ShieldAlert className="h-3.5 w-3.5 text-cmd-warning shrink-0 mt-0.5" />
        <span>
          Accounts are provisioned by your deployment administrator (see CLI or bootstrap environment settings). Private GPS and dispatch endpoints reject unauthorized requests.
        </span>
      </div>
    </div>
  );
}
