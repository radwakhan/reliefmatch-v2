import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { buildWsUrl, realOpsApi } from "../services/api";
import { withLiveGpsState } from "../utils/gpsFreshness";

const STORAGE_KEY = "reliefmatch_real_ops_auth_v1";

const RealOpsContext = createContext(null);

function loadStoredSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { token: null, user: null };
    const parsed = JSON.parse(raw);
    if (parsed?.token && parsed?.user) return parsed;
  } catch {
    // Ignore storage errors
  }
  return { token: null, user: null };
}

export function RealOpsProvider({ children }) {
  const initial = useMemo(() => loadStoredSession(), []);
  const [token, setToken] = useState(initial.token);
  const [user, setUser] = useState(initial.user);
  const [realState, setRealState] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [realWsStatus, setRealWsStatus] = useState("disconnected");
  const [realNotice, setRealNotice] = useState(null);
  const [authLoading, setAuthLoading] = useState(false);

  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);

  const showRealNotice = useCallback((text, tone = "info") => {
    setRealNotice({ id: Date.now(), text, tone });
  }, []);

  useEffect(() => {
    if (!realNotice) return undefined;
    const timer = setTimeout(() => setRealNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [realNotice]);

  const persistSession = useCallback((nextToken, nextUser) => {
    setToken(nextToken);
    setUser(nextUser);
    try {
      if (nextToken && nextUser) {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ token: nextToken, user: nextUser })
        );
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const logout = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    persistSession(null, null);
    setRealState(null);
    setRealWsStatus("disconnected");
  }, [persistSession]);

  const refreshState = useCallback(
    async (explicitToken = token) => {
      if (!explicitToken) return null;
      const snapshot = await realOpsApi.getState(explicitToken);
      setRealState(snapshot);
      return snapshot;
    },
    [token]
  );

  const login = useCallback(
    async (username, password) => {
      setAuthLoading(true);
      try {
        const res = await realOpsApi.login(username, password);
        persistSession(res.access_token, res.user);
        if (res.user.role === "operator" || res.user.role === "rescue_team") {
          const snapshot = await realOpsApi.getState(res.access_token);
          setRealState(snapshot);
        } else {
          setRealState(null);
        }
        showRealNotice(`Signed in as ${res.user.display_name} (${res.user.role})`, "success");
        return res.user;
      } finally {
        setAuthLoading(false);
      }
    },
    [persistSession, showRealNotice]
  );

  // Validate stored token on mount
  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    realOpsApi
      .me(token)
      .then((me) => {
        if (cancelled) return;
        setUser((prev) => ({ ...(prev || {}), ...me }));
        if (me.role === "operator" || me.role === "rescue_team") {
          return refreshState(token);
        }
        return null;
      })
      .catch(() => {
        if (!cancelled) logout();
      });
    return () => {
      cancelled = true;
    };
  }, [token, refreshState, logout]);

  // WebSocket live updates for authenticated operator / rescue_team sessions
  useEffect(() => {
    if (!token || !user || !["operator", "rescue_team"].includes(user.role)) {
      setRealWsStatus("disconnected");
      return undefined;
    }

    let disposed = false;

    const connect = () => {
      if (disposed) return;
      setRealWsStatus("connecting");
      const wsUrl = buildWsUrl(`/ws/real-ops?token=${encodeURIComponent(token)}`);
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!disposed) setRealWsStatus("connected");
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse(event.data);
          if (payload?.data) {
            setRealState(payload.data);
          }
        } catch {
          // Ignore non-JSON frames
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setRealWsStatus("disconnected");
        reconnectTimerRef.current = setTimeout(connect, 2500);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    const pingId = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send("ping");
      }
    }, 15000);

    return () => {
      disposed = true;
      clearInterval(pingId);
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore close errors
        }
        wsRef.current = null;
      }
    };
  }, [token, user?.role, user?.team_id]);

  // Keep GPS freshness labels synchronized client-side using backend thresholds
  useEffect(() => {
    if (!realState?.teams?.length) return undefined;
    const id = setInterval(() => setNowMs(Date.now()), 10000);
    return () => clearInterval(id);
  }, [Boolean(realState?.teams?.length)]);

  const effectiveRealState = useMemo(() => {
    if (!realState) return null;
    return {
      ...realState,
      teams: withLiveGpsState(realState.teams || [], nowMs),
    };
  }, [realState, nowMs]);

  const value = useMemo(
    () => ({
      token,
      user,
      realState: effectiveRealState,
      realWsStatus,
      realNotice,
      setRealNotice,
      showRealNotice,
      authLoading,
      login,
      logout,
      refreshState,
      isOperator: user?.role === "operator",
      isRescueTeam: user?.role === "rescue_team",
    }),
    [
      token,
      user,
      effectiveRealState,
      realWsStatus,
      realNotice,
      showRealNotice,
      authLoading,
      login,
      logout,
      refreshState,
    ]
  );

  return <RealOpsContext.Provider value={value}>{children}</RealOpsContext.Provider>;
}

export function useRealOps() {
  const ctx = useContext(RealOpsContext);
  if (!ctx) throw new Error("useRealOps must be used inside RealOpsProvider");
  return ctx;
}
