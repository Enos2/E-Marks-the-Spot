/**
 * File: web/src/vite-env.d.ts
 * Purpose: Type declarations for Vite and for the VITE_ environment variables used by the E Marks the Spot website.
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: Add every new VITE_ variable to ImportMetaEnv below.
 */
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

// File: web/src/vite-env.d.ts
// End of file