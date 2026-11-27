<!--
PROJECT: E Marks the Spot
FILE: web/README.md
STATUS: UPDATED FILE (replaces the earlier placeholder; now documents the real website foundation)

PURPOSE:
  Explains how to run and extend the E Marks the Spot website (React + Vite + TypeScript).

DETAILED EXPLANATION:
  Describes the technology, the folder layout, how the website talks to the API server safely (access token in memory,
  refresh token in an httpOnly cookie), how to start it with "npm run dev", and the rules every contributor (human or AI)
  must follow. Read ../server/docs/AI_HANDOFF.md as well: it holds the project-wide rules.
-->

# E Marks the Spot - Website

React 19 + Vite + TypeScript + React Router. It talks to the API in `../server` under `/api/v1`.

## Run it (PowerShell)
```
cd web
npm install
npm run dev
```
Open http://localhost:5173 (the port is fixed because the server's CORS list allows it).
The API server must be running for sign-in and registration to work (see the server's README steps).

## Folder layout
```
web/
  index.html                 HTML shell
  vite.config.ts             Vite settings (port 5173)
  src/
    main.tsx                 entry point (Router + AuthProvider)
    App.tsx                  route table and guards (RequireAuth, GuestOnly)
    vite-env.d.ts            typed VITE_ env variables
    lib/api.ts               the ONLY place that calls the API (typed errors, silent token refresh)
    lib/auth.tsx             session state: useAuth() -> login, register, logout
    components/Layout.tsx    header, navigation, footer, Spinner
    pages/AuthPages.tsx      LoginPage, RegisterPage
    pages/MainPages.tsx      HomePage, MyMarksPage, NotFoundPage
    styles/global.css        design tokens, dark mode, shared classes
```

## Security rules
- The access token lives in memory only. NEVER put tokens in localStorage or sessionStorage.
- The refresh token is an httpOnly cookie managed by the browser.
- Every API call goes through `src/lib/api.ts`. No raw `fetch()` in components.
- Never use `dangerouslySetInnerHTML` with user content.
- `VITE_` variables are public. No secrets in this project.

## Status
Foundation only: Home, Sign in, Create account, My Marks (empty state). Marks, map, trails, hunts, chat, help and admin pages arrive as the server modules are built.

<!--
FILE: web/README.md
End of file
-->