/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/App.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Defines every page address (route) of the E Marks the Spot website and decides who may open which page.
 *
 * DETAILED EXPLANATION:
 *   ROUTE TABLE (all inside the shared <Layout /> frame):
 *     /            Home page               everyone
 *     /login       Sign-in page            guests only  (signed-in users are sent to /my-marks)
 *     /register    Create-account page     guests only
 *     /my-marks    The user's marks        signed-in users only (guests are sent to /login)
 *     anything else  "Page not found"
 *
 *   TWO SMALL GUARD COMPONENTS live here:
 *     - RequireAuth: while the first session check runs (status "loading") it shows a spinner, so a refresh of a protected
 *       page does not flash the login screen. If the visitor is anonymous it redirects to /login and remembers the page they
 *       wanted in the router "state", so the login page can send them back after signing in.
 *     - GuestOnly: keeps signed-in users away from the login and register pages.
 *
 *   IMPORTANT SECURITY NOTE: these guards only improve the experience. They are NOT security. The real protection is the
 *   server, which checks the access token on every API request. Never put secrets in the website code.
 *
 * CONNECTS TO: web/src/lib/auth.tsx (useAuth), web/src/components/Layout.tsx, web/src/pages/*.
 *
 * AI NOTE: New pages are added as <Route> lines in the table below. Marks, hunts, chat, help and admin pages will be added
 *          here as the server modules are built. Admin-only pages must use a RequireAuth variant that checks user.isAdmin.
 */
import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import Layout, { Spinner } from "./components/Layout";
import { useAuth } from "./lib/auth";
import { LoginPage, RegisterPage } from "./pages/AuthPages";
import { HomePage, MyMarksPage, NotFoundPage } from "./pages/MainPages";

function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();

  if (status === "loading") return <Spinner label="Checking your session..." />;
  if (status !== "authenticated") {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return <>{children}</>;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { status } = useAuth();

  if (status === "loading") return <Spinner label="Checking your session..." />;
  if (status === "authenticated") return <Navigate to="/my-marks" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route
          path="login"
          element={
            <GuestOnly>
              <LoginPage />
            </GuestOnly>
          }
        />
        <Route
          path="register"
          element={
            <GuestOnly>
              <RegisterPage />
            </GuestOnly>
          }
        />
        <Route
          path="my-marks"
          element={
            <RequireAuth>
              <MyMarksPage />
            </RequireAuth>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

// File: web/src/App.tsx
// End of file