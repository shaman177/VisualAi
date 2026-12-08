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

const RequireAdmin: React.FC = () => {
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
  if (user.role !== "admin") return <Navigate to="/pending" replace />;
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

      <Route element={<RequireAdmin />}>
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

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default App;
