import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, buildWsUrl, getStoredAuthToken } from "../services/api";

const SimulationContext = createContext(null);

export function SimulationProvider({ enabled = false, children }) {
  const [simState, setSimState] = useState(null);
  const [wsStatus, setWsStatus] = useState("idle");
  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const noticeTimerRef = useRef(null);
  const seenLogKeysRef = useRef(new Set());
  const initializedLogsRef = useRef(false);

  const showNotice = useCallback((type, message) => {
    setNotice({ type, message });
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(null), 5000);
  }, []);

  const processIncomingState = useCallback(
    (nextState) => {
      if (!nextState) return;
      setSimState(nextState);
      setLoading(false);

      const logs = nextState.logs || [];
      if (!initializedLogsRef.current || nextState.tick === 0) {
        seenLogKeysRef.current = new Set(
          logs.map((l) => `${l.tick}:${l.agent}:${l.action}:${l.message}`)
        );
        initializedLogsRef.current = true;
        return;
      }

      // Surface actual backend ROUTE_REPLANNED and MISSION_DELIVERED events as user-facing notices
      for (const log of logs.slice(0, 12)) {
        const key = `${log.tick}:${log.agent}:${log.action}:${log.message}`;
        if (seenLogKeysRef.current.has(key)) continue;
        seenLogKeysRef.current.add(key);

        if (log.action === "MISSION_DELIVERED") {
          showNotice("success", `Supply Delivered: ${log.message}`);
          break;
        }
        if (log.action === "ROUTE_REPLANNED") {
          showNotice("info", `Route Recalculated: ${log.message}`);
          break;
        }
      }
      // Cap set size cleanly
      if (seenLogKeysRef.current.size > 400) {
        seenLogKeysRef.current = new Set(
          logs.slice(0, 150).map((l) => `${l.tick}:${l.agent}:${l.action}:${l.message}`)
        );
      }
    },
    [showNotice]
  );

  const refreshState = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const data = await api.getState();
      processIncomingState(data);
    } catch (err) {
      setLoading(false);
      showNotice("error", `Backend unreachable: ${err.message}`);
    }
  }, [enabled, processIncomingState, showNotice]);

  useEffect(() => {
    if (!enabled) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsStatus("idle");
      setLoading(false);
      return undefined;
    }

    let active = true;
    refreshState();

    function connectWs() {
      if (!active) return;
      const token = getStoredAuthToken();
      if (!token) {
        setWsStatus("disconnected");
        return;
      }
      const wsUrl = buildWsUrl(`/ws/simulation?token=${encodeURIComponent(token)}`);
      setWsStatus("connecting");

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) return;
        setWsStatus("connected");
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "state" && msg.payload) {
            processIncomingState(msg.payload);
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setWsStatus("disconnected");
        reconnectTimerRef.current = setTimeout(connectWs, 2000);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connectWs();

    const pingInterval = setInterval(() => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send("ping");
      }
    }, 20000);

    return () => {
      active = false;
      clearInterval(pingInterval);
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
  }, [processIncomingState, refreshState]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) {
        clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, []);

  const runAction = useCallback(
    async (fn, successMsg = null) => {
      setActionBusy(true);
      try {
        const res = await fn();
        if (res?.state) {
          processIncomingState(res.state);
        }
        if (successMsg) {
          showNotice("success", successMsg);
        } else if (res?.message) {
          showNotice("info", res.message);
        }
        return res;
      } catch (err) {
        showNotice("error", err.message || "Operation failed");
        return null;
      } finally {
        setActionBusy(false);
      }
    },
    [processIncomingState, showNotice]
  );

  const value = {
    simState,
    wsStatus,
    loading,
    actionBusy,
    notice,
    setNotice,
    showNotice,
    refreshState,
    startSim: () => runAction(() => api.startSim()),
    pauseSim: () => runAction(() => api.pauseSim()),
    resumeSim: () => runAction(() => api.resumeSim()),
    stepSim: (ticks = 1) => runAction(() => api.stepSim(ticks)),
    resetSim: () => {
      initializedLogsRef.current = false;
      return runAction(() => api.resetSim(), "Simulation reset to tick 0.");
    },
    setSpeed: (hz) => runAction(() => api.setSpeed(hz)),
    generateScenario: (name, seed) => {
      initializedLogsRef.current = false;
      return runAction(() => api.generateScenario(name, seed));
    },
    addObstacle: (x, y) => runAction(() => api.addObstacle(x, y)),
    removeObstacle: (x, y) => runAction(() => api.removeObstacle(x, y)),
    triggerReplanDemo: () => runAction(() => api.triggerReplanDemo()),
    injectEmergency: (payload) => runAction(() => api.injectEmergency(payload)),
  };

  return (
    <SimulationContext.Provider value={value}>
      {children}
    </SimulationContext.Provider>
  );
}

export function useSimulation() {
  const ctx = useContext(SimulationContext);
  if (!ctx) throw new Error("useSimulation must be used inside SimulationProvider");
  return ctx;
}
