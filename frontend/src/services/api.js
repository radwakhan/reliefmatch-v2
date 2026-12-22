const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
export const AUTH_STORAGE_KEY = "reliefmatch_real_ops_auth_v1";

export function buildWsUrl(path) {
  const configured = (import.meta.env.VITE_WS_BASE_URL || "").replace(/\/$/, "");
  if (configured) return `${configured}${path}`;
  if (API_BASE) {
    return `${API_BASE.replace(/^http/i, "ws")}${path}`;
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}${path}`;
}

export function getStoredAuthToken() {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw)?.token || null;
  } catch {
    return null;
  }
}

async function request(path, options = {}) {
  const token = getStoredAuthToken();
  const mergedHeaders = { ...(options.headers || {}) };
  if (token && !mergedHeaders.Authorization && !options.skipAuth) {
    mergedHeaders.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: mergedHeaders,
  });
  const contentType = res.headers.get("content-type") || "";

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    let code = null;
    if (contentType.includes("application/json")) {
      const errJson = await res.json().catch(() => null);
      if (errJson?.detail) detail = errJson.detail;
      if (errJson?.code) code = errJson.code;
    } else {
      const text = await res.text().catch(() => "");
      if (text) detail = text;
    }
    const err = new Error(detail);
    err.status = res.status;
    err.code = code;
    throw err;
  }

  if (contentType.includes("application/json")) {
    return res.json();
  }
  return res.text();
}

export const api = {
  getState: () => request("/api/simulation/state"),
  generateScenario: (scenarioName, seed = null) =>
    request("/api/simulation/scenario", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenario_name: scenarioName,
        seed: seed === "" || seed === null ? null : Number(seed),
      }),
    }),
  startSim: () => request("/api/simulation/start", { method: "POST" }),
  pauseSim: () => request("/api/simulation/pause", { method: "POST" }),
  resumeSim: () => request("/api/simulation/resume", { method: "POST" }),
  stepSim: (ticks = 1) =>
    request("/api/simulation/step", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticks }),
    }),
  resetSim: () => request("/api/simulation/reset", { method: "POST" }),
  setSpeed: (speedHz) =>
    request("/api/simulation/speed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ speed_hz: speedHz }),
    }),
  addObstacle: (x, y) =>
    request("/api/simulation/obstacles/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ x, y }),
    }),
  removeObstacle: (x, y) =>
    request("/api/simulation/obstacles/remove", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ x, y }),
    }),
  triggerReplanDemo: () =>
    request("/api/simulation/trigger-replan-demo", { method: "POST" }),
  injectEmergency: (payload) =>
    request("/api/simulation/emergencies/inject", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  // Emergencies & ML
  getMlStatus: () => request("/api/emergencies/ml-status"),
  assessPriority: (payload) =>
    request("/api/emergencies/assess-priority", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  listEmergencies: () => request("/api/emergencies"),
  submitEmergency: (payload) =>
    request("/api/emergencies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  dispatchEmergencies: (requestIds) =>
    request("/api/emergencies/dispatch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request_ids: requestIds }),
    }),
  importUiPathSample: (autoDispatch = false) =>
    request(`/api/emergencies/import-sample?auto_dispatch=${autoDispatch}`, {
      method: "POST",
    }),
  importUiPathCsv: (file, autoDispatch = false) => {
    const fd = new FormData();
    fd.append("file", file);
    return request(`/api/emergencies/import-csv?auto_dispatch=${autoDispatch}`, {
      method: "POST",
      body: fd,
    });
  },
  classifyMessage: (message) =>
    request("/api/emergencies/classify-message", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    }),
  classifySampleDataset: () => request("/api/emergencies/classify-sample"),
  classifyBatchCsv: (file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request("/api/emergencies/classify-batch-csv", {
      method: "POST",
      body: fd,
    });
  },

  // Resources
  getInventory: () => request("/api/resources/inventory"),
  addInventory: (payload) =>
    request("/api/resources/inventory/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  adjustInventory: (payload) =>
    request("/api/resources/inventory/adjust", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  // Analytics
  getAnalyticsSummary: () => request("/api/analytics/summary"),
  downloadAnalyticsCsv: async () => {
    const text = await request("/api/analytics/export-csv");
    const blob = new Blob([text], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "reliefmatch_telemetry.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // Knowledge RAG
  getKnowledgeStatus: () => request("/api/knowledge/status"),
  askKnowledge: (question, topK = 5) =>
    request("/api/knowledge/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, top_k: topK }),
    }),
};

function authHeaders(token, extra = {}) {
  return token
    ? { ...extra, Authorization: `Bearer ${token}` }
    : { ...extra };
}

export const realOpsApi = {
  login: (username, password) =>
    request("/api/real/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }),
  register: (payload, token = null) =>
    request("/api/real/auth/register", {
      method: "POST",
      headers: authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),
  me: (token) =>
    request("/api/real/auth/me", {
      headers: authHeaders(token),
    }),

  // Public / Reporter
  previewPriority: (payload) =>
    request("/api/real/ai-preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  submitEmergency: (payload, token = null) =>
    request("/api/real/emergencies", {
      method: "POST",
      headers: authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),
  trackEmergency: (emergencyId) =>
    request(`/api/real/emergencies/${encodeURIComponent(emergencyId)}/track`),

  // Authenticated Operations / Team
  getState: (token) =>
    request("/api/real/state", {
      headers: authHeaders(token),
    }),
  getTeams: (token) =>
    request("/api/real/teams", {
      headers: authHeaders(token),
    }),
  registerTeam: (token, payload) =>
    request("/api/real/teams", {
      method: "POST",
      headers: authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),
  updateTeamLocation: (token, teamId, payload) =>
    request(`/api/real/teams/${encodeURIComponent(teamId)}/location`, {
      method: "POST",
      headers: authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),
  toggleTeamTracking: (token, teamId, trackingActive) =>
    request(`/api/real/teams/${encodeURIComponent(teamId)}/tracking`, {
      method: "PATCH",
      headers: authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ tracking_active: trackingActive }),
    }),
  updateTeamAvailability: (token, teamId, availabilityStatus) =>
    request(`/api/real/teams/${encodeURIComponent(teamId)}/availability`, {
      method: "PATCH",
      headers: authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ availability_status: availabilityStatus }),
    }),
  getRecommendations: (token, emergencyId) =>
    request(`/api/real/emergencies/${encodeURIComponent(emergencyId)}/recommendations`, {
      headers: authHeaders(token),
    }),
  previewRoute: (token, waypoints) =>
    request("/api/real/routes/preview", {
      method: "POST",
      headers: authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ waypoints }),
    }),
  assignMission: (token, payload) =>
    request("/api/real/missions/assign", {
      method: "POST",
      headers: authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),
  updateMissionStatus: (token, missionId, status, notes = null) =>
    request(`/api/real/missions/${encodeURIComponent(missionId)}/status`, {
      method: "PATCH",
      headers: authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ status, notes }),
    }),
  addInventory: (token, payload) =>
    request("/api/real/inventory/add", {
      method: "POST",
      headers: authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),
  getAnalytics: (token) =>
    request("/api/real/analytics", {
      headers: authHeaders(token),
    }),
};
