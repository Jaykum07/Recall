import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { Brand } from "../components/layout/SidebarNavigation";
import { ApiError, apiRequest } from "../lib/api";
import { useAuth } from "./auth-context";

function internalDestination(value) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return "/dashboard";
  }

  const url = new URL(value, window.location.origin);
  if (
    url.origin !== window.location.origin ||
    /^\/login\/?$/i.test(url.pathname)
  )
    return "/dashboard";
  return url.pathname + url.search + url.hash;
}

export function LoginPage() {
  const { isAuthenticated, signIn } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const destination = internalDestination(location.state?.from);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const request = useRef(null);

  useEffect(() => {
    document.title = "Log in | Recall";
    return () => request.current?.abort();
  }, []);

  if (isAuthenticated) return <Navigate to={destination} replace />;

  async function handleSubmit(event) {
    event.preventDefault();
    if (request.current) return;

    const errors = {};
    if (!email.trim()) errors.email = "Enter your email address.";
    if (!password) errors.password = "Enter your password.";
    setFieldErrors(errors);
    setFormError("");
    if (Object.keys(errors).length) return;

    const controller = new AbortController();
    request.current = controller;
    setIsSubmitting(true);
    try {
      const response = await apiRequest("auth/login", {
        method: "POST",
        body: { email, password },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (
        !response.data?.user ||
        typeof response.data.accessToken !== "string" ||
        !response.data.accessToken
      ) {
        setFormError(
          "The server returned an unexpected response. Please try again."
        );
        return;
      }
      signIn({
        user: response.data.user,
        accessToken: response.data.accessToken,
      });
      navigate(destination, { replace: true });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (
        error instanceof ApiError &&
        error.status === 400 &&
        Array.isArray(error.errors)
      ) {
        const validationErrors = {};
        for (const detail of error.errors) {
          if (
            ["email", "password"].includes(detail.field) &&
            typeof detail.message === "string"
          ) {
            validationErrors[detail.field] = detail.message;
          }
        }
        setFieldErrors(validationErrors);
        if (!Object.keys(validationErrors).length)
          setFormError("Please check your details and try again.");
      } else if (error instanceof ApiError && error.status === 401) {
        setFormError("Invalid email or password.");
      } else if (error instanceof ApiError && error.status === 429) {
        setFormError(error.message);
      } else if (error instanceof ApiError && error.status === null) {
        setFormError(
          "Unable to connect to the server. Check your connection and try again."
        );
      } else {
        setFormError("Something went wrong. Please try again later.");
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setIsSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-5 py-10 sm:px-8">
      <div className="w-full max-w-md">
        <div className="mb-8">
          <Brand />
        </div>
        <section
          aria-labelledby="login-title"
          className="rounded-3xl border border-edge bg-white p-6 shadow-sm sm:p-9"
        >
          <h1 id="login-title" className="text-3xl font-bold tracking-tight">
            Log in
          </h1>
          <p className="mt-2 text-muted">
            Welcome back to your Recall workspace.
          </p>
          {location.state?.message && <p role="status" className="mt-4 text-sm text-muted">{location.state.message}</p>}
          <form className="mt-7 space-y-5" onSubmit={handleSubmit} noValidate>
            <div>
              <label htmlFor="email" className="block text-sm font-semibold">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? "email-error" : undefined}
                className="mt-2 min-h-11 w-full rounded-xl border border-edge bg-white px-3"
              />
              {fieldErrors.email && (
                <p id="email-error" className="mt-2 text-sm text-red-700">
                  {fieldErrors.email}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="password" className="block text-sm font-semibold">
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={
                  fieldErrors.password ? "password-error" : undefined
                }
                className="mt-2 min-h-11 w-full rounded-xl border border-edge bg-white px-3"
              />
              {fieldErrors.password && (
                <p id="password-error" className="mt-2 text-sm text-red-700">
                  {fieldErrors.password}
                </p>
              )}
            </div>
            <div
              role="alert"
              aria-atomic="true"
              className="text-sm text-red-700"
            >
              {formError ||
                (Object.keys(fieldErrors).length
                  ? "Please check the highlighted fields."
                  : "")}
            </div>
            <button
              type="submit"
              disabled={isSubmitting}
              className="min-h-11 w-full rounded-xl bg-accent px-4 font-semibold text-white hover:bg-[#194e3b] disabled:cursor-wait disabled:opacity-60"
            >
              {isSubmitting ? "Logging in…" : "Log in"}
            </button>
          </form>
          <p className="mt-6 text-sm text-muted">
            New to Recall?{" "}
            <Link to="/register" className="font-semibold text-accent hover:underline">
              Create account
            </Link>
          </p>
        </section>
      </div>
    </main>
  );
}
