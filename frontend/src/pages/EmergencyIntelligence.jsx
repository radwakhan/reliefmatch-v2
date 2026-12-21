import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  BrainCircuit,
  FileSpreadsheet,
  Send,
  Upload,
} from "lucide-react";
import { EmergencyStatusBadge, PriorityBadge } from "../components/StatusBadge";
import { useSimulation } from "../context/SimulationContext";
import { api } from "../services/api";

const EMERGENCY_TYPES = [
  "Flood",
  "Earthquake",
  "Cyclone",
  "Fire",
  "Medical Emergency",
  "Food Shortage",
  "Other",
];

const RESOURCE_TYPES = [
  "Drinking Water",
  "Food Packets",
  "First Aid Kits",
  "Medicines",
  "Rescue Boats",
  "Rescue Equipment",
];

export default function EmergencyIntelligence() {
  const { showNotice, refreshState } = useSimulation();

  const [emergency, setEmergency] = useState("Flood");
  const [location, setLocation] = useState("Varanasi");
  const [description, setDescription] = useState(
    "Families with children trapped on rooftops, water rising fast."
  );
  const [resource, setResource] = useState("Rescue Boats");
  const [quantity, setQuantity] = useState(4);
  const [autoDispatch, setAutoDispatch] = useState(false);

  const [assessment, setAssessment] = useState(null);
  const [requests, setRequests] = useState([]);
  const [simEmergencies, setSimEmergencies] = useState([]);
  const [busy, setBusy] = useState(false);
  const [csvFile, setCsvFile] = useState(null);

  const loadData = async () => {
    try {
      const res = await api.listEmergencies();
      setRequests(res.user_requests || []);
      setSimEmergencies(res.simulation_emergencies || []);
    } catch (err) {
      showNotice("error", err.message);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const res = await api.assessPriority({
          emergency,
          description,
          resource,
          quantity: Number(quantity) || 0,
        });
        setAssessment(res);
      } catch {
        // ignore transient preview error
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [emergency, description, resource, quantity]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api.submitEmergency({
        emergency,
        location,
        description,
        resource,
        quantity: Number(quantity),
        auto_dispatch: autoDispatch,
      });
      showNotice(
        "success",
        `Registered ${res.request.id} (${res.request.priority})${autoDispatch ? " and dispatched to simulation" : ""}.`
      );
      await loadData();
      if (autoDispatch) await refreshState();
    } catch (err) {
      showNotice("error", err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDispatch = async (ids) => {
    setBusy(true);
    try {
      const res = await api.dispatchEmergencies(ids);
      setRequests(res.requests || []);
      await refreshState();
      if (res.dispatched?.length) {
        showNotice("success", `Dispatched ${res.dispatched.length} request(s) to simulation.`);
      } else {
        showNotice("info", "Selected request(s) already dispatched.");
      }
    } catch (err) {
      showNotice("error", err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSampleImport = async () => {
    setBusy(true);
    try {
      const res = await api.importUiPathSample(false);
      showNotice("success", `Imported ${res.imported.length} UiPath CSV requests.`);
      await loadData();
    } catch (err) {
      showNotice("error", err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCsvUpload = async (e) => {
    e.preventDefault();
    if (!csvFile) return;
    setBusy(true);
    try {
      const res = await api.importUiPathCsv(csvFile, false);
      showNotice(
        "success",
        `Imported ${res.imported.length} CSV requests (${res.rejected.length} rejected).`
      );
      setCsvFile(null);
      await loadData();
    } catch (err) {
      showNotice("error", err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      className="space-y-3"
    >
      <div className="flex items-center justify-between border border-cmd-border/60 bg-cmd-surface px-4 py-2 rounded-sm">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-cmd-critical" />
          <h1 className="text-sm font-semibold">
            Emergency Intelligence & UiPath RPA Ingestion
          </h1>
        </div>
        <span className="text-xs font-mono text-cmd-muted">
          RULES + HUMAID ML TRIAGE
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        {/* Emergency Submission Form + Live AI Triage Preview */}
        <form
          onSubmit={handleSubmit}
          className="xl:col-span-6 border border-cmd-border bg-cmd-surface rounded-sm p-4 space-y-3 text-xs"
        >
          <div className="text-xs font-semibold uppercase tracking-wider text-cmd-muted">
            New Emergency Request
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-cmd-muted">Emergency Type</span>
              <select
                value={emergency}
                onChange={(e) => setEmergency(e.target.value)}
                className="w-full border border-cmd-border bg-cmd-bg px-2.5 py-1.5 rounded-sm"
              >
                {EMERGENCY_TYPES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-cmd-muted">Location / Sector</span>
              <input
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full border border-cmd-border bg-cmd-bg px-2.5 py-1.5 rounded-sm"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-cmd-muted">Description</span>
            <textarea
              rows={3}
              required
              minLength={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full border border-cmd-border bg-cmd-bg px-2.5 py-1.5 rounded-sm"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-cmd-muted">Required Resource</span>
              <select
                value={resource}
                onChange={(e) => setResource(e.target.value)}
                className="w-full border border-cmd-border bg-cmd-bg px-2.5 py-1.5 rounded-sm"
              >
                {RESOURCE_TYPES.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-cmd-muted">Quantity</span>
              <input
                type="number"
                min={1}
                max={100000}
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full border border-cmd-border bg-cmd-bg px-2.5 py-1.5 rounded-sm font-mono"
              />
            </label>
          </div>

          {/* Live ML + Rules Triage Box */}
          {assessment && (
            <div className="border border-cmd-border bg-cmd-elevated p-3 rounded-sm space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-cmd-text">
                  <BrainCircuit className="h-3.5 w-3.5 text-cmd-accent" />
                  Live Triage Prediction
                </span>
                <PriorityBadge priority={assessment.priority} />
              </div>
              <div className="text-[11px] text-cmd-muted">
                {(assessment.reasons || []).join(" · ")}
              </div>
              {assessment.ml ? (
                <div className="font-mono text-[11px] text-cmd-path">
                  ML Category: {assessment.ml.label} (
                  {(assessment.ml.confidence * 100).toFixed(0)}% confidence
                  {assessment.ml.requires_review ? " · Review Flagged" : ""})
                </div>
              ) : (
                assessment.ml_note && (
                  <div className="text-[11px] text-cmd-muted">{assessment.ml_note}</div>
                )
              )}
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <label className="inline-flex items-center gap-2 text-cmd-muted cursor-pointer">
              <input
                type="checkbox"
                checked={autoDispatch}
                onChange={(e) => setAutoDispatch(e.target.checked)}
                className="accent-cmd-accent"
              />
              Immediately dispatch into active simulation
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-cmd-accent text-cmd-bg font-semibold rounded-sm hover:bg-cmd-accent/90 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              Submit Request
            </button>
          </div>
        </form>

        {/* UiPath RPA CSV Ingestion */}
        <div className="xl:col-span-6 border border-cmd-border bg-cmd-surface rounded-sm p-4 space-y-3 text-xs flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2 font-semibold uppercase tracking-wider text-cmd-muted">
              <FileSpreadsheet className="h-4 w-4 text-cmd-accent" />
              UiPath RPA Batch CSV Ingestion
            </div>
            <p className="text-cmd-muted leading-relaxed">
              Import distress CSV queues generated by UiPath robots or field teams. Required
              columns:{" "}
              <span className="font-mono text-cmd-text">
                Emergency, Location, Description, Resource, Quantity
              </span>
              . All rows are validated and scored with <span className="font-mono">smart_priority</span>.
            </p>

            <div className="border border-cmd-border bg-cmd-bg p-3 rounded-sm space-y-2.5">
              <div className="text-[11px] font-mono text-cmd-muted">
                QUICK DEMO QUEUE (uipath_incoming_emergencies.csv)
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleSampleImport}
                className="px-3 py-1.5 border border-cmd-accent/40 bg-cmd-accent/15 text-cmd-accent font-medium rounded-sm hover:bg-cmd-accent/25 disabled:opacity-50"
              >
                Load Bundled UiPath CSV (5 Requests)
              </button>
            </div>

            <form
              onSubmit={handleCsvUpload}
              className="border border-cmd-border bg-cmd-bg p-3 rounded-sm space-y-2.5"
            >
              <div className="text-[11px] font-mono text-cmd-muted">
                UPLOAD VALIDATED DISTRESS CSV
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="file"
                  accept=".csv"
                  onChange={(e) => setCsvFile(e.target.files?.[0] || null)}
                  className="text-xs text-cmd-muted file:mr-2 file:py-1 file:px-2.5 file:rounded-sm file:border file:border-cmd-border file:bg-cmd-elevated file:text-cmd-text"
                />
                <button
                  type="submit"
                  disabled={!csvFile || busy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-cmd-elevated border border-cmd-border text-cmd-text rounded-sm hover:border-cmd-accent/50 disabled:opacity-40"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import CSV
                </button>
              </div>
            </form>
          </div>

          <div className="text-[11px] text-cmd-muted border-t border-cmd-border pt-2">
            User-submitted and UiPath requests remain isolated from scenario resets until you
            explicitly dispatch them into the active simulation.
          </div>
        </div>
      </div>

      {/* User & UiPath Intake Queue */}
      <div className="border border-cmd-border bg-cmd-surface rounded-sm overflow-hidden">
        <div className="flex items-center justify-between border-b border-cmd-border bg-cmd-elevated px-4 py-2 text-xs">
          <span className="font-semibold">
            Submitted & UiPath Intake Queue ({requests.length})
          </span>
          {requests.some((r) => !r.dispatched) && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                handleDispatch(requests.filter((r) => !r.dispatched).map((r) => r.id))
              }
              className="px-2.5 py-1 bg-cmd-accent text-cmd-bg font-semibold rounded-sm text-[11px]"
            >
              Dispatch All Pending to Simulation
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-cmd-border bg-cmd-bg text-[11px] font-mono uppercase text-cmd-muted">
              <tr>
                <th className="px-3 py-2">ID</th>
                <th className="px-3 py-2">Emergency / Location</th>
                <th className="px-3 py-2">Resource</th>
                <th className="px-3 py-2">Orig / Deliv / Rem</th>
                <th className="px-3 py-2">Priority</th>
                <th className="px-3 py-2">ML Category</th>
                <th className="px-3 py-2">Sim Status</th>
                <th className="px-3 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cmd-border">
              {requests.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-4 text-center text-cmd-muted">
                    No user-submitted or UiPath requests yet. Submit above or load the UiPath sample.
                  </td>
                </tr>
              ) : (
                requests.map((r) => (
                  <tr key={r.id} className="hover:bg-cmd-elevated/40">
                    <td className="px-3 py-2 font-mono">{r.id}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium">
                        {r.emergency} · {r.location}
                      </div>
                      <div className="text-[11px] text-cmd-muted truncate max-w-xs">
                        {r.description}
                      </div>
                    </td>
                    <td className="px-3 py-2">{r.resource}</td>
                    <td className="px-3 py-2 font-mono">
                      {r.original_quantity} / {r.delivered_quantity} / {r.remaining_quantity}
                    </td>
                    <td className="px-3 py-2">
                      <PriorityBadge priority={r.priority} />
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-cmd-muted">
                      {r.ml ? `${r.ml.label} (${Math.round(r.ml.confidence * 100)}%)` : "Rules"}
                    </td>
                    <td className="px-3 py-2">
                      <EmergencyStatusBadge status={r.sim_status} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      {r.dispatched ? (
                        <span className="font-mono text-[11px] text-cmd-accent">
                          {r.sim_request_id}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDispatch([r.id])}
                          className="px-2 py-1 border border-cmd-accent/40 bg-cmd-accent/15 text-cmd-accent rounded-sm text-[11px] hover:bg-cmd-accent/25"
                        >
                          Dispatch
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Active Simulation Emergencies Reference */}
      <div className="border border-cmd-border bg-cmd-surface rounded-sm overflow-hidden">
        <div className="border-b border-cmd-border bg-cmd-elevated px-4 py-2 text-xs font-semibold">
          Active Simulation Grid Emergencies ({simEmergencies.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-cmd-border bg-cmd-bg text-[11px] font-mono uppercase text-cmd-muted">
              <tr>
                <th className="px-3 py-2">ID</th>
                <th className="px-3 py-2">Sector</th>
                <th className="px-3 py-2">Resource</th>
                <th className="px-3 py-2">Orig / Res / Transit / Deliv</th>
                <th className="px-3 py-2">Priority</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cmd-border">
              {simEmergencies.map((e) => (
                <tr key={e.request_id}>
                  <td className="px-3 py-2 font-mono">{e.request_id}</td>
                  <td className="px-3 py-2">
                    {e.location_name}{" "}
                    <span className="font-mono text-[11px] text-cmd-muted">
                      ({e.pos[0]}, {e.pos[1]})
                    </span>
                  </td>
                  <td className="px-3 py-2">{e.resource}</td>
                  <td className="px-3 py-2 font-mono">
                    {e.original_quantity} / {e.reserved_quantity} / {e.in_transit_quantity} /{" "}
                    {e.delivered_quantity}
                  </td>
                  <td className="px-3 py-2">
                    <PriorityBadge priority={e.priority} />
                  </td>
                  <td className="px-3 py-2">
                    <EmergencyStatusBadge status={e.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </motion.div>
  );
}
