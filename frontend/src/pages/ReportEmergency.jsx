import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  LocateFixed,
  MapPin,
  Search,
  Send,
  ShieldAlert,
} from "lucide-react";
import RealOpsMap from "../components/RealOpsMap";
import { realOpsApi } from "../services/api";
import { useRealOps } from "../context/RealOpsContext";
import { PRIORITY_META } from "../utils/formatters";
import { detectLocalityMismatch } from "../utils/localityCheck";

const EMERGENCY_TYPES = [
  "Flood",
  "Medical Emergency",
  "Earthquake",
  "Cyclone",
  "Fire",
  "Structural Collapse",
];

const RESOURCE_OPTIONS = [
  "Drinking Water",
  "Medical Kits",
  "Food Packets",
  "Blankets",
  "Rescue Boat Fuel",
  "Portable Generators",
];

export default function ReportEmergency() {
  const { token, user, showRealNotice } = useRealOps();

  const [reporterName, setReporterName] = useState(user?.display_name || "");
  const [emergencyType, setEmergencyType] = useState("Flood");
  const [locationLabel, setLocationLabel] = useState("");
  const [description, setDescription] = useState("");
  const [resource, setResource] = useState("Drinking Water");
  const [quantity, setQuantity] = useState(25);
  const [pickedLocation, setPickedLocation] = useState({
    latitude: 28.6458,
    longitude: 77.3612,
  });
  const [locationSource, setLocationSource] = useState("map_click");
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [mismatchOverride, setMismatchOverride] = useState(false);
  const [mapFocus, setMapFocus] = useState(null);
  const [gpsStatusMsg, setGpsStatusMsg] = useState(null);
  const [gpsLoading, setGpsLoading] = useState(false);

  const localityMismatch = useMemo(
    () =>
      detectLocalityMismatch(
        locationLabel,
        pickedLocation.latitude,
        pickedLocation.longitude
      ),
    [locationLabel, pickedLocation.latitude, pickedLocation.longitude]
  );

  useEffect(() => {
    setMismatchOverride(false);
  }, [locationLabel, pickedLocation.latitude, pickedLocation.longitude]);

  const [aiPreview, setAiPreview] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedRecord, setSubmittedRecord] = useState(null);
  const [submitError, setSubmitError] = useState(null);

  const [trackIdInput, setTrackIdInput] = useState("");
  const [trackedStatus, setTrackedStatus] = useState(null);
  const [trackError, setTrackError] = useState(null);

  // Debounced live AI priority preview
  useEffect(() => {
    if (description.trim().length < 5) {
      setAiPreview(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      realOpsApi
        .previewPriority({
          emergency: emergencyType,
          description,
          resource,
          quantity: Number(quantity) || 1,
        })
        .then(setAiPreview)
        .catch(() => setAiPreview(null));
    }, 350);
    return () => clearTimeout(timer);
  }, [emergencyType, description, resource, quantity]);

  const handleUseBrowserGps = () => {
    if (!navigator.geolocation) {
      setGpsStatusMsg("Geolocation is not supported by this browser.");
      return;
    }
    setGpsLoading(true);
    setGpsStatusMsg("Requesting device GPS location...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPickedLocation({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
        });
        setMapFocus([
          Number(pos.coords.latitude.toFixed(6)),
          Number(pos.coords.longitude.toFixed(6)),
        ]);
        setLocationSource("gps");
        setLocationConfirmed(true);
        setGpsStatusMsg(
          `GPS acquired (±${Math.round(pos.coords.accuracy)}m accuracy).`
        );
        setGpsLoading(false);
      },
      (err) => {
        setGpsStatusMsg(
          err.code === 1
            ? "Location permission denied. Tap the map below to choose coordinates manually."
            : `GPS unavailable (${err.message}). Note: mobile Wi-Fi browsers require HTTPS for GPS; tap the map below instead.`
        );
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleSnapToMismatchLocality = () => {
    if (!localityMismatch) return;
    const { lat, lon, name } = localityMismatch.locality;
    setPickedLocation({ latitude: lat, longitude: lon });
    setMapFocus([lat, lon]);
    setLocationSource("map_click");
    setLocationConfirmed(true);
    setGpsStatusMsg(`Map pin centered near ${name}. Tap the map to refine the exact spot.`);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (localityMismatch && !mismatchOverride) {
      setSubmitError(
        `Your entered locality ("${locationLabel.trim()}") is ~${localityMismatch.distanceKm} km away from the selected coordinates. Update your map pin, click "Move Pin to ${localityMismatch.locality.name}", or confirm the coordinates below.`
      );
      return;
    }
    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await realOpsApi.submitEmergency(
        {
          reporter_name: reporterName.trim(),
          emergency_type: emergencyType,
          location_label: locationLabel.trim(),
          description: description.trim(),
          resource,
          quantity: Number(quantity),
          latitude: Number(pickedLocation.latitude),
          longitude: Number(pickedLocation.longitude),
          location_source: locationSource,
        },
        token
      );
      setSubmittedRecord(res.emergency);
      setTrackIdInput(res.emergency.id);
      setTrackedStatus({
        id: res.emergency.id,
        status: res.emergency.status,
        priority: res.emergency.priority,
        emergency_type: res.emergency.emergency_type,
        location_label: res.emergency.location_label,
        resource: res.emergency.resource,
        quantity: res.emergency.quantity,
        delivered_quantity: res.emergency.delivered_quantity,
        ai_reasons: res.emergency.ai_reasons,
        assigned_mission: null,
      });
      showRealNotice(`Emergency submitted: ${res.emergency.id}`, "success");
    } catch (err) {
      if (err?.status === 503 || err?.code === "database_unavailable") {
        setSubmitError(
          "The relief database is temporarily waking up or reconnecting. Your emergency details are still in the form — please wait a few seconds and click Submit Emergency Report again."
        );
      } else {
        setSubmitError(err.message || "Submission failed. Your form inputs have been preserved.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrackLookup = async (e) => {
    e.preventDefault();
    setTrackError(null);
    if (!trackIdInput.trim()) return;
    try {
      const res = await realOpsApi.trackEmergency(trackIdInput.trim());
      setTrackedStatus(res);
    } catch (err) {
      setTrackedStatus(null);
      setTrackError(err.message || "Request ID not found");
    }
  };

  const previewMeta = aiPreview ? PRIORITY_META[aiPreview.priority] : null;

  return (
    <div className="mx-auto max-w-6xl space-y-3 pb-6">
      {/* Citizen Privacy & Prototype Notice */}
      <div className="rounded-sm border border-cmd-warning/40 bg-cmd-warning/5 px-3 py-2 flex items-start gap-2 text-xs">
        <ShieldAlert className="h-4 w-4 text-cmd-warning shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-cmd-text">
            Academic Prototype — Emergency Relief Submission:
          </span>{" "}
          <span className="text-cmd-muted">
            Your name and exact coordinates are visible only to authorized relief coordinators and never shown on public tracking pages.
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Reporting Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 rounded-sm border border-cmd-border/70 bg-cmd-surface p-4 space-y-3"
        >
          <div className="flex items-center justify-between border-b border-cmd-border/60 pb-2">
            <h1 className="text-sm font-semibold text-cmd-text flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-cmd-critical" />
              Report an Emergency
            </h1>
            {previewMeta && (
              <span
                className={`px-2 py-0.5 rounded-sm text-[11px] font-semibold ${previewMeta.bg} ${previewMeta.text}`}
              >
                Est. Urgency: {aiPreview.priority}
              </span>
            )}
          </div>

          {submitError && (
            <div className="rounded-sm border border-cmd-critical/50 bg-cmd-critical/10 px-3 py-2 text-xs text-cmd-critical">
              {submitError}
            </div>
          )}

          {submittedRecord && (
            <div className="rounded-sm border border-cmd-success/50 bg-cmd-success/10 px-3 py-2.5 text-xs space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-cmd-success">
                <CheckCircle2 className="h-4 w-4" />
                Request Submitted: <span className="font-mono">{submittedRecord.id}</span>
              </div>
              <div className="text-cmd-text">
                Estimated urgency: <strong>{submittedRecord.priority}</strong> (advisory). Save your tracking ID{" "}
                <code className="font-mono text-cmd-accent">{submittedRecord.id}</code>.
              </div>
              <Link
                to={`/track?id=${encodeURIComponent(submittedRecord.id)}`}
                className="inline-block font-medium text-cmd-accent hover:underline"
              >
                Open Dedicated Status Tracker →
              </Link>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-mono text-cmd-muted mb-1">
                REPORTER NAME
              </label>
              <input
                type="text"
                required
                minLength={2}
                placeholder="Your full name"
                value={reporterName}
                onChange={(e) => setReporterName(e.target.value)}
                className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-2 text-xs text-cmd-text focus:border-cmd-accent focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-mono text-cmd-muted mb-1">
                EMERGENCY TYPE
              </label>
              <select
                value={emergencyType}
                onChange={(e) => setEmergencyType(e.target.value)}
                className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-2 text-xs text-cmd-text focus:border-cmd-accent focus:outline-none"
              >
                {EMERGENCY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-mono text-cmd-muted mb-1">
              LANDMARK / ADDRESS LABEL
            </label>
            <input
              type="text"
              required
              minLength={2}
              placeholder="e.g. Indirapuram Shakti Khand III"
              value={locationLabel}
              onChange={(e) => setLocationLabel(e.target.value)}
              className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-2 text-xs text-cmd-text focus:border-cmd-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono text-cmd-muted mb-1">
              SITUATION DESCRIPTION (AI PRIORITY INPUT)
            </label>
            <textarea
              required
              minLength={5}
              rows={3}
              placeholder="Describe injuries, trapped residents, water depth, or urgent medical needs..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-2 text-xs text-cmd-text focus:border-cmd-accent focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-mono text-cmd-muted mb-1">
                RESOURCE NEEDED
              </label>
              <select
                value={resource}
                onChange={(e) => setResource(e.target.value)}
                className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-2 text-xs text-cmd-text focus:border-cmd-accent focus:outline-none"
              >
                {RESOURCE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-mono text-cmd-muted mb-1">
                QUANTITY
              </label>
              <input
                type="number"
                min={1}
                max={100000}
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full rounded-sm border border-cmd-border bg-cmd-bg px-3 py-2 text-xs font-mono text-cmd-text focus:border-cmd-accent focus:outline-none"
              />
            </div>
          </div>

          {/* Location Capture & Confirmation Controls */}
          <div className="rounded-sm border border-cmd-border/60 bg-cmd-bg p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-cmd-text flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-cmd-accent" />
                Incident Coordinates ({locationSource === "gps" ? "Device GPS" : locationSource === "manual" ? "Manual Entry" : "Map Pin"})
              </span>
              <button
                type="button"
                disabled={gpsLoading}
                onClick={handleUseBrowserGps}
                className="inline-flex items-center gap-1.5 rounded-sm bg-cmd-elevated border border-cmd-accent/50 px-2.5 py-1 text-xs font-medium text-cmd-accent hover:bg-cmd-accent/15 disabled:opacity-50"
              >
                <LocateFixed className="h-3.5 w-3.5" />
                <span>{gpsLoading ? "Locating..." : "Use My GPS"}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="text-[11px] text-cmd-muted">Latitude</span>
                <input
                  type="number"
                  step="0.000001"
                  value={pickedLocation.latitude}
                  onChange={(e) => {
                    setLocationSource("manual");
                    setLocationConfirmed(true);
                    setPickedLocation((p) => ({
                      ...p,
                      latitude: Number(e.target.value),
                    }));
                  }}
                  className="w-full rounded-sm border border-cmd-border bg-cmd-surface px-2.5 py-1.5 text-xs font-mono text-cmd-text"
                />
              </div>
              <div>
                <span className="text-[11px] text-cmd-muted">Longitude</span>
                <input
                  type="number"
                  step="0.000001"
                  value={pickedLocation.longitude}
                  onChange={(e) => {
                    setLocationSource("manual");
                    setLocationConfirmed(true);
                    setPickedLocation((p) => ({
                      ...p,
                      longitude: Number(e.target.value),
                    }));
                  }}
                  className="w-full rounded-sm border border-cmd-border bg-cmd-surface px-2.5 py-1.5 text-xs font-mono text-cmd-text"
                />
              </div>
            </div>

            {!locationConfirmed && !localityMismatch && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-cmd-border/60 bg-cmd-surface px-2.5 py-1.5 text-[11px] text-cmd-muted">
                <span>Tap the map or click Use My GPS to set the exact pin.</span>
                <button
                  type="button"
                  onClick={() => setLocationConfirmed(true)}
                  className="text-cmd-accent hover:underline font-medium shrink-0"
                >
                  Confirm default pin
                </button>
              </div>
            )}

            {localityMismatch && (
              <div className="rounded-sm border border-cmd-warning/60 bg-cmd-warning/10 p-2.5 text-xs space-y-2">
                <div className="text-cmd-warning font-medium">
                  Locality mismatch (~{localityMismatch.distanceKm} km): You entered{" "}
                  <strong>{locationLabel.trim()}</strong>, while the selected map pin is in another area. Routing uses the selected coordinates.
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSnapToMismatchLocality}
                    className="rounded-sm bg-cmd-warning px-2.5 py-1 text-[11px] font-semibold text-cmd-bg hover:opacity-90"
                  >
                    Move Pin to {localityMismatch.locality.name}
                  </button>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-cmd-text cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mismatchOverride}
                      onChange={(e) => setMismatchOverride(e.target.checked)}
                    />
                    Keep current coordinates
                  </label>
                </div>
              </div>
            )}

            {gpsStatusMsg && (
              <div className="text-[11px] text-cmd-muted">{gpsStatusMsg}</div>
            )}

            <div className="rounded-sm border border-cmd-border/40 bg-cmd-surface px-2.5 py-1.5 text-[11px] text-cmd-muted flex flex-wrap items-center justify-between gap-1">
              <span>
                Locality label: <strong className="text-cmd-text">{locationLabel.trim() || "Not entered"}</strong>
              </span>
              <span className="font-mono text-cmd-accent">
                Pin: {Number(pickedLocation.latitude).toFixed(4)}, {Number(pickedLocation.longitude).toFixed(4)}
              </span>
            </div>
          </div>

          {aiPreview?.reasons?.length > 0 && (
            <div className="rounded-sm bg-cmd-bg px-3 py-2 text-[11px] text-cmd-muted">
              <strong className="text-cmd-text">Advisory Urgency Note:</strong>{" "}
              {aiPreview.reasons.join(" · ")}. Final verification is performed by an operator (not a certified medical assessment).
            </div>
          )}
          <div className="flex items-center gap-1.5 text-[11px] text-cmd-muted">
            <Lock className="h-3.5 w-3.5 shrink-0 text-cmd-accent" />
            <span>Private location &amp; contact details stay restricted to authorized coordinators.</span>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 rounded-sm bg-cmd-accent px-4 py-2.5 text-xs font-semibold text-cmd-bg hover:opacity-90 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{submitting ? "Submitting Emergency..." : "Submit Emergency Report"}</span>
          </button>
        </form>

        {/* Right Column: Interactive Map Pin Picker + Request Status Tracker */}
        <div className="lg:col-span-7 space-y-3">
          <RealOpsMap
            pickerMode
            pickedLocation={pickedLocation}
            centerOn={mapFocus}
            onPickLocation={(coords) => {
              setPickedLocation(coords);
              setLocationSource("map_click");
              setLocationConfirmed(true);
            }}
            heightClass="h-[380px] sm:h-[430px]"
          />

          {/* Public Safe Request Status Tracker */}
          <div className="rounded-sm border border-cmd-border/70 bg-cmd-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-mono uppercase tracking-wider text-cmd-muted flex items-center gap-1.5">
                <Search className="h-3.5 w-3.5 text-cmd-accent" />
                Track Emergency Request Status
              </h2>
              <span className="text-[10px] text-cmd-muted">
                Private team GPS coordinates are withheld for safety
              </span>
            </div>

            <form onSubmit={handleTrackLookup} className="flex gap-2">
              <input
                type="text"
                placeholder="Enter Request ID (e.g. REAL-A1B2C3)"
                value={trackIdInput}
                onChange={(e) => setTrackIdInput(e.target.value)}
                className="flex-1 rounded-sm border border-cmd-border bg-cmd-bg px-3 py-1.5 text-xs font-mono text-cmd-text uppercase focus:border-cmd-accent focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-sm border border-cmd-accent bg-cmd-accent/15 px-3 py-1.5 text-xs font-semibold text-cmd-accent hover:bg-cmd-accent/25"
              >
                Track
              </button>
            </form>

            {trackError && (
              <div className="text-xs text-cmd-critical">{trackError}</div>
            )}

            {trackedStatus && (
              <div className="rounded-sm border border-cmd-border/60 bg-cmd-bg p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-cmd-text">
                    {trackedStatus.id} · {trackedStatus.emergency_type}
                  </span>
                  <span className="px-2 py-0.5 rounded-sm bg-cmd-accent/15 text-cmd-accent font-mono text-[11px]">
                    {trackedStatus.status}
                  </span>
                </div>
                <div className="text-cmd-muted">
                  Location: <span className="text-cmd-text">{trackedStatus.location_label}</span> ·
                  Priority: <strong className="text-cmd-text">{trackedStatus.priority}</strong> ·
                  Delivered: {trackedStatus.delivered_quantity}/{trackedStatus.quantity}{" "}
                  {trackedStatus.resource}
                </div>
                {trackedStatus.assigned_mission && (
                  <div className="text-[11px] text-cmd-accent">
                    Assigned Unit: {trackedStatus.assigned_mission.team_name} (
                    {trackedStatus.assigned_mission.vehicle_type}) · Supply Depot:{" "}
                    {trackedStatus.assigned_mission.supply_centre_name}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
