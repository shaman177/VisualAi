import React, { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Eye, EyeOff, Wrench } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import { useAuth } from "../auth/AuthContext";

const changeSchema = z
  .object({
    current_password: z.string().min(1, "Enter your temporary password."),
    new_password: z.string().min(8, "New password must be at least 8 characters."),
    confirm_password: z.string().min(1, "Confirm your new password."),
  })
  .refine((d) => d.new_password === d.confirm_password, {
    path: ["confirm_password"],
    message: "Passwords do not match.",
  });

type ChangeForm = z.infer<typeof changeSchema>;

export const ChangePasswordPage: React.FC = () => {
  const { user, isLoading, setUser, logout } = useAuth();
  const navigate = useNavigate();
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ChangeForm>({
    resolver: zodResolver(changeSchema),
    mode: "onBlur",
  });

  if (isLoading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (!user.must_change_password) {
    return (
      <Navigate
        to={
          user.role === "approver"
            ? "/approver"
            : user.role === "technician"
              ? "/technician"
              : "/"
        }
        replace
      />
    );
  }

  const onSubmit = async (values: ChangeForm) => {
    setServerError(null);
    try {
      const updated = await api.changePassword({
        current_password: values.current_password,
        new_password: values.new_password,
      });
      setUser(updated);
      toast.success("Password updated");
      navigate(
        updated.role === "approver"
          ? "/approver"
          : updated.role === "technician"
            ? "/technician"
            : "/",
        { replace: true }
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError(err.message);
      } else {
        setServerError("We couldn't update your password. Try again.");
      }
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <Wrench size={20} style={{ color: "var(--coolant)" }} />
          <span>PlantGuard CMMS</span>
        </div>

        <div className="auth-header">
          <h1>Set your new password</h1>
          <p>
            You signed in with a temporary password. Choose a personal password before continuing.
          </p>
        </div>

        {serverError && (
          <div className="callout callout--danger" role="alert">
            {serverError}
          </div>
        )}

        <form className="form" onSubmit={handleSubmit(onSubmit)} noValidate>
          <div className="field">
            <label className="field__label" htmlFor="cp-current">
              Temporary password
            </label>
            <div className="input-wrap">
              <input
                id="cp-current"
                type={showCurrent ? "text" : "password"}
                className="input"
                aria-invalid={!!errors.current_password}
                {...register("current_password")}
              />
              <button
                type="button"
                className="input-wrap__toggle"
                aria-label={showCurrent ? "Hide password" : "Show password"}
                onClick={() => setShowCurrent((s) => !s)}
              >
                {showCurrent ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            {errors.current_password && (
              <span className="field__error">{errors.current_password.message}</span>
            )}
          </div>

          <div className="field">
            <label className="field__label" htmlFor="cp-new">
              New password
            </label>
            <span className="field__hint">Use at least 8 characters.</span>
            <div className="input-wrap">
              <input
                id="cp-new"
                type={showNew ? "text" : "password"}
                className="input"
                aria-invalid={!!errors.new_password}
                {...register("new_password")}
              />
              <button
                type="button"
                className="input-wrap__toggle"
                aria-label={showNew ? "Hide password" : "Show password"}
                onClick={() => setShowNew((s) => !s)}
              >
                {showNew ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            {errors.new_password && (
              <span className="field__error">{errors.new_password.message}</span>
            )}
          </div>

          <div className="field">
            <label className="field__label" htmlFor="cp-confirm">
              Confirm new password
            </label>
            <input
              id="cp-confirm"
              type={showNew ? "text" : "password"}
              className="input"
              aria-invalid={!!errors.confirm_password}
              {...register("confirm_password")}
            />
            {errors.confirm_password && (
              <span className="field__error">{errors.confirm_password.message}</span>
            )}
          </div>

          <div style={{ display: "flex", gap: "var(--s-2)", justifyContent: "flex-end" }}>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={async () => {
                await logout();
                navigate("/login", { replace: true });
              }}
            >
              Sign out
            </button>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
            >
              Save password
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
