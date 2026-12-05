/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/main.tsx
 * STATUS: UPDATED FILE - mounts the ThemeSync component (inside the AuthProvider) so the theme is saved on and restored from the member's account.
 *
 * PURPOSE:
 *   Entry point of the E Marks the Spot website: sets the theme, then mounts React with the theme provider, the router and the auth provider.
 *
 * DETAILED EXPLANATION:
 *   - initTheme() runs first, before React renders anything, so the page opens in the person's theme instead of flashing the default one.
 *   - PROVIDER ORDER matters: ThemeProvider (colours) wraps BrowserRouter (addresses), which wraps AuthProvider (who is signed in), which wraps App (pages).
 *   - ThemeSync sits next to App inside the AuthProvider. It draws nothing; after sign-in it restores the theme saved on the account and saves later changes.
 *
 * AI NOTE: Do not add pages here; pages register themselves (see lib/page-registry.ts).
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import ThemeSync from "./components/ThemeSync";
import { AuthProvider } from "./lib/auth";
import { ThemeProvider } from "./lib/theme";
import { initTheme } from "./lib/themes";
import "./styles/global.css";

initTheme();

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root was not found in index.html");
}

createRoot(rootElement).render(
  <StrictMode>
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <ThemeSync />
          <App />
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  </StrictMode>,
);

// File: web/src/main.tsx
// End of file