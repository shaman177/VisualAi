import React, { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Eye, EyeOff, Wrench } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import { useAuth } from "../auth/AuthContext";

const signupSchema = z.object({
  organization_name: z.string().optional(),
  full_name: z.string().min(2, "Enter your full name."),
  email: z.string().email("Enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters."),
});

type SignupForm = z.infer<typeof signupSchema>;

export const SignupPage: React.FC = () => {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [pendingNotice, setPendingNotice] = useState(false);

  const { data: status, isLoading } = useQuery({
    queryKey: ["auth", "signup-status"],
    queryFn: api.signupStatus,
  });

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<SignupForm>({
    resolver: zodResolver(signupSchema),
    mode: "onBlur",
  });

  if (user) {
    if (user.must_change_password) return <Navigate to="/change-password" replace />;
    if (user.role === "approver") return <Navigate to="/approver" replace />;
    if (user.role === "technician") return <Navigate to="/technician" replace />;
    return <Navigate to="/" replace />;
  }

  const onSubmit = async (values: SignupForm) => {
    setServerError(null);
    try {
      const res = await api.signup(values);
      await queryClient.invalidateQueries({ queryKey: ["auth", "signup-status"] });
      if (res.pending_approval) {
        setPendingNotice(true);
      } else {
        setUser(res.user);
        navigate("/", { replace: true });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.fields) {
          for (const [k, msg] of Object.entries(err.fields)) {
            if (k === "email" || k === "full_name" || k === "password") {
              setError(k, { message: msg });
            }
          }
        }
        setServerError(err.message);
      } else {
        setServerError("We couldn't create the account right now. Try again.");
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

        {isLoading ? (
          <div style={{ display: "grid", gap: "var(--s-3)" }}>
            <div className="skeleton" style={{ height: 26, width: "65%" }} />
            <div className="skeleton" style={{ height: 36 }} />
            <div className="skeleton" style={{ height: 36 }} />
          </div>
        ) : pendingNotice ? (
          <div style={{ display: "grid", gap: "var(--s-4)" }}>
            <div className="auth-header">
              <h1>Account requested</h1>
              <p>
                Your technician account has been created and is awaiting admin approval. You can
                sign in once an admin activates your account.
              </p>
            </div>
            <Link to="/login" className="btn btn--primary btn--lg">
              Back to sign in
            </Link>
          </div>
        ) : !status?.open ? (
          <div style={{ display: "grid", gap: "var(--s-4)" }}>
            <div className="auth-header">
              <h1>Sign-up is closed</h1>
              <p>
                An organization admin has already set up this workspace. Ask your admin to create
                your account from Plan and users.
              </p>
            </div>
            <Link to="/login" className="btn btn--primary btn--lg">
              Go to sign in
            </Link>
          </div>
        ) : (
          <>
            <div className="auth-header">
              <h1>
                {status.mode === "first_admin"
                  ? "Create your admin account"
                  : "Request technician access"}
              </h1>
              <p>
                {status.mode === "first_admin"
                  ? "Set up your organization and first administrator account."
                  : "New accounts start inactive as technicians until an admin approves them."}
              </p>
            </div>

            {serverError && (
              <div className="callout callout--danger" role="alert">
                {serverError}
              </div>
            )}

            <form className="form" onSubmit={handleSubmit(onSubmit)} noValidate>
              {status.mode === "first_admin" && (
                <div className="field">
                  <label className="field__label" htmlFor="signup-org">
                    Organization name <span className="field__optional">optional</span>
                  </label>
                  <input
                    id="signup-org"
                    type="text"
                    className="input"
                    placeholder="Acme Manufacturing"
                    {...register("organization_name")}
                  />
                </div>
              )}

              <div className="field">
                <label className="field__label" htmlFor="signup-name">
                  Full name
                </label>
                <input
                  id="signup-name"
                  type="text"
                  autoComplete="name"
                  className="input"
                  aria-invalid={!!errors.full_name}
                  {...register("full_name")}
                />
                {errors.full_name && <span className="field__error">{errors.full_name.message}</span>}
              </div>

              <div className="field">
                <label className="field__label" htmlFor="signup-email">
                  Email
                </label>
                <input
                  id="signup-email"
                  type="email"
                  autoComplete="email"
                  className="input"
                  aria-invalid={!!errors.email}
                  {...register("email")}
                />
                {errors.email && <span className="field__error">{errors.email.message}</span>}
              </div>

              <div className="field">
                <label className="field__label" htmlFor="signup-password">
                  Password
                </label>
                <span className="field__hint">Use at least 8 characters.</span>
                <div className="input-wrap">
                  <input
                    id="signup-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    className="input"
                    aria-invalid={!!errors.password}
                    {...register("password")}
                  />
                  <button
                    type="button"
                    className="input-wrap__toggle"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((s) => !s)}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {errors.password && <span className="field__error">{errors.password.message}</span>}
              </div>

              <button
                type="submit"
                className="btn btn--primary btn--lg"
                disabled={isSubmitting}
                aria-busy={isSubmitting}
              >
                {status.mode === "first_admin" ? "Create admin account" : "Create account"}
              </button>
            </form>

            <div className="auth-footer">
              Already have an account? <Link to="/login">Sign in</Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
