import React from "react";
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth/AuthContext";
import { AppShell } from "./components/AppShell";
import { TableSkeleton } from "./components/ui";
import { LoginPage } from "./pages/LoginPage";
import { SignupPage } from "./pages/SignupPage";
import { ChangePasswordPage } from "./pages/ChangePasswordPage";
import { PendingWorkspacePage } from "./pages/PendingWorkspacePage";
import { HomePage } from "./pages/HomePage";
import { PlanAndUsersPage } from "./pages/PlanAndUsersPage";
import { PlantsPage } from "./pages/PlantsPage";
import { PlantDetailPage } from "./pages/PlantDetailPage";
import { AssetTypesPage } from "./pages/AssetTypesPage";
import { CreateAssetTypeWizard } from "./pages/CreateAssetTypeWizard";
import { AssetTypeDetailPage } from "./pages/AssetTypeDetailPage";
import { AssetsPage } from "./pages/AssetsPage";
import { CreateAssetWizard } from "./pages/CreateAssetWizard";
import { AssetDetailPage } from "./pages/AssetDetailPage";
import { RulesPage } from "./pages/RulesPage";
import { RuleBuilderPage } from "./pages/RuleBuilderPage";
import { ActivityLogPage } from "./pages/ActivityLogPage";
import { ApproverPage } from "./pages/ApproverPage";
import { TechnicianPage } from "./pages/TechnicianPage";
import type { UserRole } from "./api/types";

function roleHome(role: UserRole): string {
  if (role === "approver") return "/approver";
  if (role === "technician") return "/technician";
  return "/";
}

const RequireRole: React.FC<{ role: UserRole }> = ({ role }) => {
  const { user, isLoading } = useAuth();
  if (isLoading) {
    return (
      <div className="content">
        <TableSkeleton rows={4} cols={4} />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (user.must_change_password) return <Navigate to="/change-password" replace />;
  if (user.role !== role) return <Navigate to={roleHome(user.role)} replace />;
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
};

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/change-password" element={<ChangePasswordPage />} />
      <Route path="/pending" element={<PendingWorkspacePage />} />

      <Route element={<RequireRole role="admin" />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/plan-and-users" element={<PlanAndUsersPage />} />
        <Route path="/plants" element={<PlantsPage />} />
        <Route path="/plants/:id" element={<PlantDetailPage />} />
        <Route path="/asset-types" element={<AssetTypesPage />} />
        <Route path="/asset-types/new" element={<CreateAssetTypeWizard />} />
        <Route path="/asset-types/:id" element={<AssetTypeDetailPage />} />
        <Route path="/assets" element={<AssetsPage />} />
        <Route path="/assets/new" element={<CreateAssetWizard />} />
        <Route path="/assets/:id" element={<AssetDetailPage />} />
        <Route path="/rules" element={<RulesPage />} />
        <Route path="/rules/new" element={<RuleBuilderPage />} />
        <Route path="/rules/:id/edit" element={<RuleBuilderPage />} />
        <Route path="/activity" element={<ActivityLogPage />} />
      </Route>

      <Route element={<RequireRole role="approver" />}>
        <Route path="/approver" element={<ApproverPage view="queues" />} />
        <Route path="/approver/history" element={<ApproverPage view="history" />} />
        <Route path="/approver/assets" element={<ApproverPage view="assets" />} />
        <Route path="/approver/assets/:id" element={<ApproverPage view="assets" />} />
      </Route>

      <Route element={<RequireRole role="technician" />}>
        <Route path="/technician" element={<TechnicianPage view="workspace" />} />
        <Route path="/technician/history" element={<TechnicianPage view="history" />} />
        <Route path="/technician/assets" element={<TechnicianPage view="assets" />} />
        <Route path="/technician/assets/:id" element={<TechnicianPage view="assets" />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default App;
