import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import ErrorBoundary from "./components/ErrorBoundary";
import { RealOpsProvider, useRealOps } from "./context/RealOpsContext";
import PublicLayout from "./layouts/PublicLayout";
import RescueTeamLayout from "./layouts/RescueTeamLayout";
import OperatorLayout from "./layouts/OperatorLayout";
import PublicLanding from "./pages/PublicLanding";
import ReportEmergency from "./pages/ReportEmergency";
import TrackRequest from "./pages/TrackRequest";
import AuthLogin from "./pages/AuthLogin";
import RescueTeamPortal from "./pages/RescueTeamPortal";
import OperatorCommandCenter from "./pages/OperatorCommandCenter";
import EmergencyManagement from "./pages/EmergencyManagement";
import RescueTracking from "./pages/RescueTracking";
import RealOpsLogistics from "./pages/RealOpsLogistics";
import RealOpsAnalytics from "./pages/RealOpsAnalytics";
import MessageClassifier from "./pages/MessageClassifier";
import KnowledgeAssistant from "./pages/KnowledgeAssistant";
import RoboticsLab from "./pages/RoboticsLab";

function RequireRole({ allowedRoles, redirectTo, children }) {
  const { user } = useRealOps();
  if (!user || !allowedRoles.includes(user.role)) {
    return <Navigate to={redirectTo} replace />;
  }
  return children;
}

export default function App() {
  return (
    <ErrorBoundary fullScreen title="ReliefMatch Application Recovery">
      <RealOpsProvider>
        <BrowserRouter>
          <Routes>
          {/* Public & Citizen Website */}
          <Route
            path="/"
            element={
              <PublicLayout>
                <PublicLanding />
              </PublicLayout>
            }
          />
          <Route
            path="/report"
            element={
              <PublicLayout>
                <ReportEmergency />
              </PublicLayout>
            }
          />
          <Route
            path="/track"
            element={
              <PublicLayout>
                <TrackRequest />
              </PublicLayout>
            }
          />
          <Route
            path="/team/login"
            element={
              <PublicLayout>
                <AuthLogin expectedRole="rescue_team" />
              </PublicLayout>
            }
          />
          <Route
            path="/operator/login"
            element={
              <PublicLayout>
                <AuthLogin expectedRole="operator" />
              </PublicLayout>
            }
          />

          {/* Rescue Team Portal (Mobile-First, Isolated from Operator Admin) */}
          <Route
            path="/team"
            element={
              <RequireRole allowedRoles={["rescue_team", "operator"]} redirectTo="/team/login">
                <RescueTeamLayout>
                  <RescueTeamPortal />
                </RescueTeamLayout>
              </RequireRole>
            }
          />

          {/* Operator Command Center & Consolidated Subsystems */}
          <Route
            path="/operator/*"
            element={
              <RequireRole allowedRoles={["operator"]} redirectTo="/operator/login">
                <OperatorLayout>
                  <Routes>
                    <Route path="command" element={<OperatorCommandCenter />} />
                    <Route path="emergencies" element={<EmergencyManagement />} />
                    <Route path="tracking" element={<RescueTracking />} />
                    <Route path="resources" element={<RealOpsLogistics />} />
                    <Route path="analytics" element={<RealOpsAnalytics />} />
                    <Route path="classifier" element={<MessageClassifier />} />
                    <Route path="knowledge" element={<KnowledgeAssistant />} />
                    <Route path="robotics" element={<RoboticsLab />} />
                    <Route path="*" element={<Navigate to="/operator/command" replace />} />
                  </Routes>
                </OperatorLayout>
              </RequireRole>
            }
          />

          {/* Compatible Route Redirects */}
          <Route path="/real/report" element={<Navigate to="/report" replace />} />
          <Route path="/real/team" element={<Navigate to="/team" replace />} />
          <Route path="/real/command" element={<Navigate to="/operator/command" replace />} />
          <Route path="/real/logistics" element={<Navigate to="/operator/resources" replace />} />
          <Route path="/simulator" element={<Navigate to="/operator/robotics" replace />} />
          <Route path="/fleet" element={<Navigate to="/operator/robotics" replace />} />
          <Route path="/agents" element={<Navigate to="/operator/robotics" replace />} />
          <Route path="/analytics" element={<Navigate to="/operator/robotics" replace />} />
          <Route path="/classifier" element={<Navigate to="/operator/classifier" replace />} />
          <Route path="/knowledge" element={<Navigate to="/operator/knowledge" replace />} />
          <Route path="/emergencies" element={<Navigate to="/operator/emergencies" replace />} />
          <Route path="/logistics" element={<Navigate to="/operator/resources" replace />} />

          <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </RealOpsProvider>
    </ErrorBoundary>
  );
}
