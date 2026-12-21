import React, { useState } from "react";
import { Boxes, Plus, ShieldAlert, Users } from "lucide-react";
import { useRealOps } from "../context/RealOpsContext";
import { realOpsApi } from "../services/api";

export default function RealOpsLogistics() {
  const { token, user, realState, refreshState, showRealNotice, isOperator } = useRealOps();

  const [teamName, setTeamName] = useState("");
  const [membersText, setMembersText] = useState("");
  const [vehicleType, setVehicleType] = useState("4x4 Rescue SUV");
  const [capacity, setCapacity] = useState(100);
  const [resourcesText, setResourcesText] = useState("Drinking Water, Medical Kits, Blankets");
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [creatingTeam, setCreatingTeam] = useState(false);

  const [centreId, setCentreId] = useState("SC-IND");
  const [stockResource, setStockResource] = useState("Drinking Water");
  const [stockQty, setStockQty] = useState(50);
  const [addingStock, setAddingStock] = useState(false);

  const teams = realState?.teams || [];
  const supplyCentres = realState?.supply_centres || [];
  const inventory = realState?.inventory || [];
  const inventoryLogs = (realState?.activity_logs || []).filter((l) =>
    ["inventory_added", "mission_assigned", "mission_delivered", "mission_cancelled"].includes(
      l.event_type
    )
  );

  const handleAvailabilityChange = async (teamId, nextStatus) => {
    try {
      await realOpsApi.updateTeamAvailability(token, teamId, nextStatus);
      await refreshState();
      showRealNotice(`Updated team availability to ${nextStatus}`, "success");
    } catch (err) {
      showRealNotice(err.message || "Could not update availability", "error");
    }
  };

  const handleRegisterTeam = async (e) => {
    e.preventDefault();
    setCreatingTeam(true);
    try {
      await realOpsApi.registerTeam(token, {
        team_name: teamName.trim(),
        members: membersText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        vehicle_type: vehicleType.trim(),
        carrying_capacity: Number(capacity),
        available_resources: resourcesText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        login_username: loginUsername.trim() || null,
        login_password: loginPassword.trim() || null,
      });
      await refreshState();
      setTeamName("");
      setMembersText("");
      setLoginUsername("");
      setLoginPassword("");
      showRealNotice("Rescue team registered cleanly", "success");
    } catch (err) {
      showRealNotice(err.message || "Team registration failed", "error");
    } finally {
      setCreatingTeam(false);
    }
  };

  const handleAddStock = async (e) => {
    e.preventDefault();
    setAddingStock(true);
    try {
      await realOpsApi.addInventory(token, {
        supply_centre_id: centreId,
        resource: stockResource.trim(),
        quantity: Number(stockQty),
      });
      await refreshState();
      showRealNotice(`Added ${stockQty} ${stockResource} to ${centreId}`, "success");
    } catch (err) {
      showRealNotice(err.message || "Failed to update stock", "error");
    } finally {
      setAddingStock(false);
    }
  };

  if (!user || !["operator", "rescue_team"].includes(user.role)) {
    return (
      <div className="mx-auto max-w-xl rounded-sm border border-cmd-border bg-cmd-surface p-6 text-xs space-y-2 mt-6">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <ShieldAlert className="h-4 w-4 text-cmd-warning" />
          Operator Sign In Required
        </div>
        <p className="text-cmd-muted">
          Sign in from Real Ops Center first to register rescue teams or manage supply centre inventory.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Register New Rescue Team */}
        <form
          onSubmit={handleRegisterTeam}
          className="lg:col-span-5 rounded-sm border border-cmd-border bg-cmd-surface p-4 space-y-2.5"
        >
          <div className="flex items-center justify-between border-b border-cmd-border/60 pb-2">
            <h1 className="text-sm font-semibold flex items-center gap-2">
              <Users className="h-4 w-4 text-cmd-accent" />
              Register Rescue Team
            </h1>
            {!isOperator && (
              <span className="text-[10px] font-mono text-cmd-warning">
                OPERATOR ONLY
              </span>
            )}
          </div>

          <div>
            <label className="block text-[10px] font-mono text-cmd-muted mb-1">
              TEAM NAME
            </label>
            <input
              type="text"
              required
              disabled={!isOperator}
              placeholder="e.g. Delta Medical Unit"
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-1.5 text-xs text-cmd-text disabled:opacity-50"
            />
          </div>

          <div>
            <label className="block text-[10px] font-mono text-cmd-muted mb-1">
              TEAM MEMBERS (COMMA SEPARATED)
            </label>
            <input
              type="text"
              disabled={!isOperator}
              placeholder="Dr. A. Rao, S. Kapoor, M. Iqbal"
              value={membersText}
              onChange={(e) => setMembersText(e.target.value)}
              className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-1.5 text-xs text-cmd-text disabled:opacity-50"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-mono text-cmd-muted mb-1">
                VEHICLE TYPE
              </label>
              <input
                type="text"
                required
                disabled={!isOperator}
                value={vehicleType}
                onChange={(e) => setVehicleType(e.target.value)}
                className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-1.5 text-xs text-cmd-text disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono text-cmd-muted mb-1">
                CARRYING CAPACITY
              </label>
              <input
                type="number"
                min={1}
                required
                disabled={!isOperator}
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-1.5 text-xs font-mono text-cmd-text disabled:opacity-50"
              />
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-mono text-cmd-muted mb-1">
              SUPPORTED RESOURCES
            </label>
            <input
              type="text"
              disabled={!isOperator}
              value={resourcesText}
              onChange={(e) => setResourcesText(e.target.value)}
              className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-1.5 text-xs text-cmd-text disabled:opacity-50"
            />
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-cmd-border/40">
            <div>
              <label className="block text-[10px] font-mono text-cmd-muted mb-1">
                MOBILE LOGIN USER (OPT)
              </label>
              <input
                type="text"
                disabled={!isOperator}
                placeholder="team_delta"
                value={loginUsername}
                onChange={(e) => setLoginUsername(e.target.value)}
                className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-1.5 text-xs text-cmd-text disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono text-cmd-muted mb-1">
                PASSWORD (MIN 6)
              </label>
              <input
                type="password"
                disabled={!isOperator}
                placeholder="••••••••"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-1.5 text-xs text-cmd-text disabled:opacity-50"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={!isOperator || creatingTeam}
            className="w-full flex items-center justify-center gap-1.5 rounded-sm bg-cmd-accent px-3 py-2 text-xs font-semibold text-cmd-bg disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{creatingTeam ? "Registering..." : "Register Rescue Team"}</span>
          </button>
        </form>

        {/* Registered Teams + Inventory */}
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-sm border border-cmd-border bg-cmd-surface p-4 space-y-2.5">
            <h2 className="text-xs font-mono uppercase tracking-wider text-cmd-muted">
              Registered Rescue Teams ({teams.length})
            </h2>
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {teams.map((t) => (
                <div
                  key={t.id}
                  className="rounded-sm border border-cmd-border/60 bg-cmd-bg px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-semibold text-cmd-text">
                      {t.team_name}{" "}
                      <span className="font-mono text-[10px] text-cmd-muted">({t.id})</span>
                    </div>
                    <div className="text-[11px] text-cmd-muted">
                      {t.vehicle_type} · Cap {t.carrying_capacity} · Members:{" "}
                      {(t.members || []).join(", ") || "—"}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-[11px]">
                    {isOperator ? (
                      <select
                        aria-label={`Availability for ${t.team_name}`}
                        value={t.availability_status}
                        onChange={(e) => handleAvailabilityChange(t.id, e.target.value)}
                        className="rounded-sm border border-cmd-border bg-cmd-surface px-2 py-1 text-[11px] text-cmd-accent"
                      >
                        <option value="Available">Available</option>
                        <option value="Busy">Busy</option>
                        <option value="Offline">Offline</option>
                      </select>
                    ) : (
                      <span className="text-cmd-accent">{t.availability_status}</span>
                    )}
                    <span className="text-[10px] text-cmd-muted">GPS: {t.gps_status}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Supply Centre Inventory Ledger */}
          <div className="rounded-sm border border-cmd-border bg-cmd-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-mono uppercase tracking-wider text-cmd-muted flex items-center gap-1.5">
                <Boxes className="h-3.5 w-3.5 text-cmd-accent" />
                Real Supply Centre Inventory (SQLite)
              </h2>
            </div>

            {isOperator && (
              <form onSubmit={handleAddStock} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <select
                  value={centreId}
                  onChange={(e) => setCentreId(e.target.value)}
                  className="rounded-sm border border-cmd-border bg-cmd-bg px-2 py-1.5 text-xs text-cmd-text"
                >
                  {supplyCentres.map((sc) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={stockResource}
                  onChange={(e) => setStockResource(e.target.value)}
                  className="rounded-sm border border-cmd-border bg-cmd-bg px-2 py-1.5 text-xs text-cmd-text"
                />
                <input
                  type="number"
                  min={1}
                  required
                  value={stockQty}
                  onChange={(e) => setStockQty(e.target.value)}
                  className="rounded-sm border border-cmd-border bg-cmd-bg px-2 py-1.5 text-xs font-mono text-cmd-text"
                />
                <button
                  type="submit"
                  disabled={addingStock}
                  className="rounded-sm bg-cmd-accent px-3 py-1.5 text-xs font-semibold text-cmd-bg"
                >
                  {addingStock ? "Saving..." : "+ Add Stock"}
                </button>
              </form>
            )}

            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-left text-[13px]">
                <thead className="border-b border-cmd-border text-xs font-medium text-cmd-muted">
                  <tr>
                    <th className="py-2 pr-3">Supply Centre</th>
                    <th className="py-2 pr-3">Resource</th>
                    <th className="py-2 pr-3 text-right">Available</th>
                    <th className="py-2 pr-3 text-right">Reserved</th>
                    <th className="py-2 text-right">Delivered</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-cmd-border/40">
                  {inventory.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 pr-3 text-cmd-text">{row.supply_centre_name}</td>
                      <td className="py-2 pr-3 text-cmd-muted">{row.resource}</td>
                      <td className="py-2 pr-3 text-right font-medium tabular-nums text-cmd-success">
                        {row.available}
                      </td>
                      <td className="py-2 pr-3 text-right font-medium tabular-nums text-cmd-warning">
                        {row.reserved}
                      </td>
                      <td className="py-2 text-right font-medium tabular-nums text-cmd-path">
                        {row.delivered}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Supply Centres & Inventory Audit Activity */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-sm border border-cmd-border bg-cmd-surface p-3.5 space-y-2">
              <h3 className="text-xs font-mono uppercase tracking-wider text-cmd-muted">
                Supply Centres ({supplyCentres.length})
              </h3>
              <div className="space-y-1.5 text-xs">
                {supplyCentres.map((sc) => (
                  <div
                    key={sc.id}
                    className="rounded-sm border border-cmd-border/40 bg-cmd-bg px-2.5 py-1.5"
                  >
                    <div className="font-semibold text-cmd-text">{sc.name}</div>
                    <div className="text-[11px] text-cmd-muted">{sc.address}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-sm border border-cmd-border bg-cmd-surface p-3.5 space-y-2">
              <h3 className="text-xs font-mono uppercase tracking-wider text-cmd-muted">
                Inventory &amp; Dispatch Activity
              </h3>
              <div className="space-y-1.5 max-h-40 overflow-y-auto text-[11px]">
                {inventoryLogs.length === 0 ? (
                  <div className="text-cmd-muted">No inventory transactions recorded yet.</div>
                ) : (
                  inventoryLogs.slice(0, 10).map((log) => (
                    <div
                      key={log.id}
                      className="rounded-sm border border-cmd-border/40 bg-cmd-bg px-2.5 py-1.5"
                    >
                      <div className="font-mono text-[10px] text-cmd-accent">
                        {log.event_type} · {log.created_at?.slice(11, 19)} UTC
                      </div>
                      <div className="text-cmd-text">{log.message}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
