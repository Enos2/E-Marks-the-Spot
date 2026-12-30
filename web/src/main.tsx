/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/main.tsx
 * STATUS: UPDATED FILE - adds the I18nProvider (English and Kiswahili interface).
 *
 * PURPOSE:
 *   Entry point of the E Marks the Spot website: sets the theme, then mounts React with the error boundary, the language provider, the theme provider, the router and the auth provider.
 *
 * DETAILED EXPLANATION:
 *   - initTheme() runs first, before React renders anything, so the page opens in the person's theme instead of flashing the default one.
 *   - installClientErrorReporting() starts listening for script errors and failed promises anywhere on the page and reports them to the server (without personal data).
 *   - PROVIDER ORDER matters: ErrorBoundary (catches any crash below it) wraps I18nProvider (the language), which wraps ThemeProvider (colours), which wraps BrowserRouter (addresses), which wraps
 *     AuthProvider (who is signed in), which wraps App (pages).
 *   - ThemeSync sits next to App inside the AuthProvider. It draws nothing; after sign-in it restores the theme saved on the account and saves later changes.
 *
 * AI NOTE: Do not add pages here; pages register themselves (see lib/page-registry.ts). Keep ErrorBoundary as the outermost wrapper.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import ErrorBoundary from "./components/ErrorBoundary";
import ThemeSync from "./components/ThemeSync";
import { installClientErrorReporting } from "./lib/client-errors";
import { AuthProvider } from "./lib/auth";
import { I18nProvider } from "./lib/i18n";
import { ThemeProvider } from "./lib/theme";
import { initTheme } from "./lib/themes";
import "./styles/global.css";

initTheme();
installClientErrorReporting();

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root was not found in index.html");
}

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary>
      <I18nProvider>
        <ThemeProvider>
          <BrowserRouter>
            <AuthProvider>
              <ThemeSync />
              <App />
            </AuthProvider>
          </BrowserRouter>
        </ThemeProvider>
      </I18nProvider>
    </ErrorBoundary>
  </StrictMode>,
);

// File: web/src/main.tsx
// End of file