import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Boxes, Plus, Warehouse } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useSimulation } from "../context/SimulationContext";
import { api } from "../services/api";

const RESOURCES = [
  "Drinking Water",
  "Food Packets",
  "First Aid Kits",
  "Medicines",
  "Rescue Boats",
  "Rescue Equipment",
];

export default function ResourceLogistics() {
  const { simState, showNotice, refreshState } = useSimulation();
  const [data, setData] = useState(null);
  const [resource, setResource] = useState("Drinking Water");
  const [location, setLocation] = useState("");
  const [quantity, setQuantity] = useState(100);
  const [busy, setBusy] = useState(false);

  const loadInventory = async () => {
    try {
      const res = await api.getInventory();
      setData(res);
      if (!location && res.bases?.length) {
        setLocation(res.bases[0].location_name);
      }
    } catch (err) {
      showNotice("error", err.message);
    }
  };

  useEffect(() => {
    loadInventory();
  }, [simState?.tick]);

  const handleAddStock = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api.addInventory({
        resource,
        location,
        quantity: Number(quantity),
      });
      setData(res);
      showNotice("success", res.message);
      await refreshState();
    } catch (err) {
      showNotice("error", err.message);
    } finally {
      setBusy(false);
    }
  };

  const totals = data?.totals || {
    available: 0,
    reserved: 0,
    in_transit: 0,
    delivered: 0,
    total: 0,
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
          <Boxes className="h-4 w-4 text-cmd-accent" />
          <h1 className="text-sm font-semibold">
            Resource Logistics & InventoryLedger Accounting
          </h1>
        </div>
        <span className="text-xs font-mono text-cmd-muted">
          CONSERVED LEDGER TOTAL: {totals.total} UNITS
        </span>
      </div>

      {/* Ledger Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {[
          { label: "Available", val: totals.available, cls: "text-cmd-accent" },
          { label: "Reserved", val: totals.reserved, cls: "text-cmd-warning" },
          { label: "In Transit", val: totals.in_transit, cls: "text-cmd-path" },
          { label: "Delivered", val: totals.delivered, cls: "text-cmd-success" },
          { label: "Ledger Total", val: totals.total, cls: "text-cmd-text" },
        ].map((item) => (
          <div
            key={item.label}
            className="border border-cmd-border bg-cmd-surface p-3 rounded-sm"
          >
            <div className="text-[10px] font-mono uppercase text-cmd-muted">
              {item.label}
            </div>
            <div className={`text-xl font-mono font-semibold mt-0.5 ${item.cls}`}>
              {item.val}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        {/* Base Stock Table */}
        <div className="xl:col-span-7 border border-cmd-border bg-cmd-surface rounded-sm overflow-hidden">
          <div className="flex items-center justify-between border-b border-cmd-border bg-cmd-elevated px-4 py-2 text-xs font-semibold">
            <span className="inline-flex items-center gap-2">
              <Warehouse className="h-3.5 w-3.5 text-cmd-accent" />
              Authoritative Depot Stock Ledger
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-cmd-border bg-cmd-bg text-[11px] font-mono uppercase text-cmd-muted">
                <tr>
                  <th className="px-3 py-2">Resource</th>
                  <th className="px-3 py-2">Base Location</th>
                  <th className="px-3 py-2">Available</th>
                  <th className="px-3 py-2">Reserved</th>
                  <th className="px-3 py-2">In Transit</th>
                  <th className="px-3 py-2">Delivered</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cmd-border font-mono">
                {(data?.records || []).map((rec) => (
                  <tr key={`${rec.resource}-${rec.location}`} className="hover:bg-cmd-elevated/40">
                    <td className="px-3 py-2 font-sans font-medium">{rec.resource}</td>
                    <td className="px-3 py-2 font-sans">{rec.location}</td>
                    <td className="px-3 py-2 text-cmd-accent">{rec.available}</td>
                    <td className="px-3 py-2 text-cmd-warning">{rec.reserved}</td>
                    <td className="px-3 py-2 text-cmd-path">{rec.in_transit}</td>
                    <td className="px-3 py-2 text-cmd-success">{rec.delivered}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Add Stock + Demand vs Supply */}
        <div className="xl:col-span-5 space-y-3">
          <form
            onSubmit={handleAddStock}
            className="border border-cmd-border bg-cmd-surface rounded-sm p-3.5 space-y-2.5 text-xs"
          >
            <div className="font-semibold">Replenish Base Depot Stock</div>
            <div className="grid grid-cols-3 gap-2">
              <select
                value={resource}
                onChange={(e) => setResource(e.target.value)}
                className="border border-cmd-border bg-cmd-bg px-2 py-1.5 rounded-sm"
              >
                {RESOURCES.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
              <select
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="border border-cmd-border bg-cmd-bg px-2 py-1.5 rounded-sm"
              >
                {(data?.bases || []).map((b) => (
                  <option key={b.id} value={b.location_name}>
                    {b.location_name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                max={50000}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="border border-cmd-border bg-cmd-bg px-2 py-1.5 rounded-sm font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-cmd-accent text-cmd-bg font-semibold rounded-sm hover:bg-cmd-accent/90 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Stock to Depot
            </button>
          </form>

          <div className="border border-cmd-border bg-cmd-surface rounded-sm p-3.5">
            <div className="text-xs font-semibold mb-2">
              Remaining Demand vs Available Stock
            </div>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.demand_vs_supply || []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#263341" />
                  <XAxis dataKey="resource" tick={{ fill: "#94A3B8", fontSize: 10 }} />
                  <YAxis tick={{ fill: "#94A3B8", fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#161F2A",
                      borderColor: "#263341",
                      fontSize: "12px",
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <Bar dataKey="remaining_demand" name="Remaining Demand" fill="#FF4D4F" />
                  <Bar dataKey="available_stock" name="Available Stock" fill="#00C2A8" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* resource_matcher Allocation Recommendations */}
      <div className="border border-cmd-border bg-cmd-surface rounded-sm overflow-hidden">
        <div className="border-b border-cmd-border bg-cmd-elevated px-4 py-2 text-xs font-semibold">
          Allocation Recommendations (`resource_matcher` on unreserved stock)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-cmd-border bg-cmd-bg text-[11px] font-mono uppercase text-cmd-muted">
              <tr>
                <th className="px-3 py-2">Request</th>
                <th className="px-3 py-2">Resource</th>
                <th className="px-3 py-2">Unassigned Qty</th>
                <th className="px-3 py-2">Matchable</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Recommended Sources</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cmd-border">
              {(data?.recommendations || []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-cmd-muted">
                    All emergency demand is currently assigned or fulfilled.
                  </td>
                </tr>
              ) : (
                data.recommendations.map((rec) => (
                  <tr key={rec["Request ID"]}>
                    <td className="px-3 py-2 font-mono">{rec["Request ID"]}</td>
                    <td className="px-3 py-2">{rec.Resource}</td>
                    <td className="px-3 py-2 font-mono">{rec["Requested Quantity"]}</td>
                    <td className="px-3 py-2 font-mono text-cmd-accent">
                      {rec["Recommended Quantity"]}
                    </td>
                    <td className="px-3 py-2">{rec["Matching Status"]}</td>
                    <td className="px-3 py-2 font-mono text-[11px] text-cmd-muted">
                      {rec.Recommendations.map(
                        (s) => `${s["Recommended Quantity"]}@ ${s.Location}`
                      ).join(", ") || "None"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </motion.div>
  );
}
