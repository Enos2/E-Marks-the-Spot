/**
 * File: web/vite.config.ts
 * Purpose: Vite build and dev-server settings for the E Marks the Spot website.
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: The dev server port is fixed to 5173 (strictPort) because the API server's CORS_ORIGINS allow-list
 *          contains http://localhost:5173. If you change the port, update server/.env CORS_ORIGINS too.
 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    target: "es2022",
    sourcemap: false,
  },
});

// File: web/vite.config.ts
// End of file