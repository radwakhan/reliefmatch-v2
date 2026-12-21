import React, { useState } from "react";
import { AlertTriangle, X } from "lucide-react";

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

export default function InjectEmergencyModal({ coords, onClose, onSubmit }) {
  const [emergency, setEmergency] = useState("Flood");
  const [location, setLocation] = useState(
    coords ? `Sector-${coords.x}-${coords.y}` : "Sector-Custom"
  );
  const [description, setDescription] = useState(
    "Families trapped on rooftop, water rising fast and urgent supplies needed."
  );
  const [resource, setResource] = useState("Drinking Water");
  const [quantity, setQuantity] = useState(40);
  const [priority, setPriority] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    await onSubmit({
      x: coords?.x ?? null,
      y: coords?.y ?? null,
      emergency,
      location,
      description,
      resource,
      quantity: Number(quantity),
      priority: priority || null,
    });
    setSubmitting(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md border border-cmd-border bg-cmd-surface rounded-sm shadow-2xl">
        <div className="flex items-center justify-between border-b border-cmd-border bg-cmd-elevated px-4 py-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <AlertTriangle className="h-4 w-4 text-cmd-critical" />
            Inject Emergency{" "}
            {coords ? (
              <span className="font-mono text-xs text-cmd-accent">
                ({coords.x}, {coords.y})
              </span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-cmd-muted hover:text-cmd-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-cmd-muted">Emergency Type</span>
              <select
                value={emergency}
                onChange={(e) => setEmergency(e.target.value)}
                className="w-full border border-cmd-border bg-cmd-bg px-2.5 py-1.5 rounded-sm text-cmd-text"
              >
                {EMERGENCY_TYPES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-cmd-muted">Sector / Location</span>
              <input
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full border border-cmd-border bg-cmd-bg px-2.5 py-1.5 rounded-sm text-cmd-text"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-cmd-muted">Situation Description (used by TriageAgent)</span>
            <textarea
              required
              minLength={3}
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full border border-cmd-border bg-cmd-bg px-2.5 py-1.5 rounded-sm text-cmd-text"
            />
          </label>

          <div className="grid grid-cols-3 gap-3">
            <label className="block space-y-1 col-span-1">
              <span className="text-cmd-muted">Resource</span>
              <select
                value={resource}
                onChange={(e) => setResource(e.target.value)}
                className="w-full border border-cmd-border bg-cmd-bg px-2 py-1.5 rounded-sm text-cmd-text"
              >
                {RESOURCE_TYPES.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-cmd-muted">Quantity</span>
              <input
                type="number"
                min={1}
                max={10000}
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full border border-cmd-border bg-cmd-bg px-2.5 py-1.5 rounded-sm font-mono text-cmd-text"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-cmd-muted">Override Priority</span>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full border border-cmd-border bg-cmd-bg px-2 py-1.5 rounded-sm text-cmd-text"
              >
                <option value="">Auto (ML+Rules)</option>
                <option value="Critical">Critical</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-cmd-border">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 border border-cmd-border bg-cmd-elevated rounded-sm text-cmd-muted hover:text-cmd-text"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-3 py-1.5 bg-cmd-critical text-white font-semibold rounded-sm hover:bg-cmd-critical/90 disabled:opacity-50"
            >
              {submitting ? "Injecting..." : "Inject Into Grid"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
