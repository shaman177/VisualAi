import React from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { LogOut, Wrench } from "lucide-react";
import { useAuth } from "../auth/AuthContext";

export const PendingWorkspacePage: React.FC = () => {
  const { user, isLoading, logout } = useAuth();
  const navigate = useNavigate();

  if (isLoading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.must_change_password) return <Navigate to="/change-password" replace />;
  if (user.role === "admin") return <Navigate to="/" replace />;

  const roleLabel = user.role === "approver" ? "Approver" : "Technician";

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <Wrench size={20} style={{ color: "var(--coolant)" }} />
          <span>PlantGuard CMMS</span>
        </div>

        <div className="auth-header">
          <h1>Your workspace is coming in the next release</h1>
          <p>
            You are signed in as <strong>{user.full_name}</strong> ({roleLabel}). Only the admin
            console is active in Phase 1.
          </p>
        </div>

        <button
          type="button"
          className="btn btn--secondary btn--lg"
          onClick={async () => {
            await logout();
            navigate("/login", { replace: true });
          }}
        >
          <LogOut />
          Sign out
        </button>
      </div>
    </div>
  );
};
