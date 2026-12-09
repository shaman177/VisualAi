import React, { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Eye, EyeOff, Wrench } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import { useAuth } from "../auth/AuthContext";

const loginSchema = z.object({
  email: z.string().email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
});

type LoginForm = z.infer<typeof loginSchema>;

function roleHomePath(role: string): string {
  if (role === "approver") return "/approver";
  if (role === "technician") return "/technician";
  return "/";
}

export const LoginPage: React.FC = () => {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const { data: signupStatus } = useQuery({
    queryKey: ["auth", "signup-status"],
    queryFn: api.signupStatus,
  });

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    mode: "onBlur",
  });

  if (user) {
    if (user.must_change_password) return <Navigate to="/change-password" replace />;
    return <Navigate to={roleHomePath(user.role)} replace />;
  }

  const onSubmit = async (values: LoginForm) => {
    setServerError(null);
    try {
      const loggedIn = await api.login(values);
      setUser(loggedIn);
      if (loggedIn.must_change_password) {
        navigate("/change-password", { replace: true });
      } else {
        navigate(roleHomePath(loggedIn.role), { replace: true });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError(err.message);
      } else {
        setServerError("We couldn't reach the server. Try again.");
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
          <h1>Sign in</h1>
          <p>Sign in to manage plants, machines, and maintenance rules.</p>
        </div>

        {serverError && (
          <div className="callout callout--danger" role="alert">
            {serverError}
          </div>
        )}

        <form className="form" onSubmit={handleSubmit(onSubmit)} noValidate>
          <div className="field">
            <label className="field__label" htmlFor="login-email">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              className="input"
              aria-invalid={!!errors.email}
              {...register("email")}
            />
            {errors.email && <span className="field__error">{errors.email.message}</span>}
          </div>

          <div className="field">
            <label className="field__label" htmlFor="login-password">
              Password
            </label>
            <div className="input-wrap">
              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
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
            Sign in
          </button>
        </form>

        {signupStatus?.open && (
          <div className="auth-footer">
            {signupStatus.mode === "first_admin" ? (
              <>
                First time here? <Link to="/signup">Create your admin account</Link>
              </>
            ) : (
              <>
                Need an account? <Link to="/signup">Request access</Link>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
