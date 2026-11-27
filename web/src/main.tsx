/**
 * File: web/src/main.tsx
 * Purpose: Entry point of the E Marks the Spot website: mounts React with the router and the auth provider.
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: Provider order matters: BrowserRouter wraps AuthProvider wraps App.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./lib/auth";
import "./styles/global.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root was not found in index.html");
}

createRoot(rootElement).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);

// File: web/src/main.tsx
// End of file