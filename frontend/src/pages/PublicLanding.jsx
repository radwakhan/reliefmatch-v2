import React from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Lock,
  MapPin,
  Navigation,
  Search,
  ShieldAlert,
} from "lucide-react";

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Share Location & Need",
    desc: "Citizens submit essential supply requests using device GPS or by selecting the incident location on an interactive map.",
    icon: MapPin,
  },
  {
    step: "02",
    title: "Operator Review & Assignment",
    desc: "Authorized operators review submitted requests, verify depot stock availability, and assign an available rescue team.",
    icon: ClipboardCheck,
  },
  {
    step: "03",
    title: "Track Delivery Progress",
    desc: "Requesters check live fulfillment stages using their private tracking ID without exposing personal details publicly.",
    icon: CheckCircle2,
  },
];

export default function PublicLanding() {
  return (
    <div className="space-y-8 py-2 sm:py-4">
      {/* Hero Section */}
      <section className="rounded-sm border border-cmd-border/70 bg-cmd-surface p-6 sm:p-10">
        <div className="max-w-3xl space-y-5">
          <div className="flex items-center gap-2.5 text-xs font-medium text-cmd-accent">
            <span className="inline-flex h-2 w-2 rounded-full bg-cmd-accent" />
            <span>ReliefMatch Disaster Relief Coordination Platform</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight text-cmd-text leading-[1.15]">
            Coordinated disaster relief from request to delivery.
          </h1>

          <p className="text-sm sm:text-base text-cmd-muted leading-relaxed max-w-2xl">
            Submit urgent relief requests with your location, track fulfillment progress with a private request ID, or sign in as an authorized field unit or operations coordinator.
          </p>

          <div className="flex flex-col sm:flex-row flex-wrap gap-3 pt-1">
            <Link
              to="/report"
              className="inline-flex items-center justify-center gap-2 rounded-sm bg-cmd-critical px-6 py-3 text-sm font-semibold text-white hover:opacity-90 transition-opacity"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Report an Emergency</span>
              <ArrowRight className="h-4 w-4 shrink-0" />
            </Link>

            <Link
              to="/track"
              className="inline-flex items-center justify-center gap-2 rounded-sm border border-cmd-accent/60 bg-cmd-accent/10 px-6 py-3 text-sm font-semibold text-cmd-accent hover:bg-cmd-accent/20 transition-colors"
            >
              <Search className="h-4 w-4 shrink-0" />
              <span>Track Your Request</span>
            </Link>
          </div>

          <div className="flex items-start gap-2.5 rounded-sm border border-cmd-warning/40 bg-cmd-warning/10 px-3.5 py-2.5 text-xs text-cmd-warning">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              <strong>Academic Prototype Notice:</strong> ReliefMatch is a student/academic prototype and is <strong>not</strong> an official government or certified emergency dispatch service. In life-threatening situations, contact local emergency authorities immediately.
            </span>
          </div>
        </div>
      </section>

      {/* How Coordination Works */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg sm:text-xl font-semibold text-cmd-text">
            How Emergency Coordination Works
          </h2>
          <p className="text-xs sm:text-sm text-cmd-muted mt-1">
            Requests follow a transparent three-step workflow from intake to delivery confirmation.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {WORKFLOW_STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="rounded-sm border border-cmd-border/70 bg-cmd-surface p-5 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex h-9 w-9 items-center justify-center rounded-sm bg-cmd-accent/15 text-cmd-accent">
                    <Icon className="h-4 w-4" />
                  </div>
                  <span className="font-mono text-xs text-cmd-muted">STEP {item.step}</span>
                </div>
                <h3 className="text-sm sm:text-base font-semibold text-cmd-text">
                  {item.title}
                </h3>
                <p className="text-xs sm:text-[13px] text-cmd-muted leading-relaxed">
                  {item.desc}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Role-Specific Entry Points & Privacy */}
      <section className="space-y-3">
        <h2 className="text-base sm:text-lg font-semibold text-cmd-text">
          Role Portals &amp; Data Privacy
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Link
            to="/team/login"
            className="rounded-sm border border-cmd-border/70 bg-cmd-surface p-5 hover:border-cmd-accent/70 transition-colors flex flex-col justify-between gap-3"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm sm:text-base font-semibold text-cmd-text">
                  Rescue Team Login
                </span>
                <Navigation className="h-4 w-4 text-cmd-accent" />
              </div>
              <p className="text-xs sm:text-[13px] text-cmd-muted leading-relaxed">
                For field teams with issued credentials to view assigned missions, share live GPS updates, and confirm deliveries.
              </p>
            </div>
            <div className="text-xs font-semibold text-cmd-accent">
              Open Rescue Portal →
            </div>
          </Link>

          <Link
            to="/operator/login"
            className="rounded-sm border border-cmd-border/70 bg-cmd-surface p-5 hover:border-cmd-accent/70 transition-colors flex flex-col justify-between gap-3"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm sm:text-base font-semibold text-cmd-text">
                  Operator Login
                </span>
                <Lock className="h-4 w-4 text-cmd-accent" />
              </div>
              <p className="text-xs sm:text-[13px] text-cmd-muted leading-relaxed">
                For authorized coordinators managing incoming requests, vehicle assignments, depot stock, and analytics.
              </p>
            </div>
            <div className="text-xs font-semibold text-cmd-accent">
              Open Operator Console →
            </div>
          </Link>

          <div className="rounded-sm border border-cmd-border/70 bg-cmd-surface p-5 space-y-2">
            <div className="text-sm sm:text-base font-semibold text-cmd-text">
              Privacy &amp; Location Protection
            </div>
            <p className="text-xs sm:text-[13px] text-cmd-muted leading-relaxed">
              Public request tracking never reveals reporter names, exact coordinates, or rescue team GPS positions. Location telemetry requires authenticated role access.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
