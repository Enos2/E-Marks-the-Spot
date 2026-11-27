<!--
PROJECT: E Marks the Spot
FILE: mobile/README.md
STATUS: NEW FILE (re-created after the Expo project was generated; replaces the earlier placeholder)

PURPOSE:
  Explains how to run and extend the E Marks the Spot mobile app (React Native with Expo and Expo Router).

DETAILED EXPLANATION:
  Describes the technology, the folder layout, how the app talks to the API server safely (access token in memory, refresh
  token in encrypted secure storage), how to start it with "npm run dev" on an emulator or a real phone, and the rules every
  contributor (human or AI) must follow. Read ../server/docs/AI_HANDOFF.md as well: it holds the project-wide rules.
-->

# E Marks the Spot - Mobile App

React Native + Expo (TypeScript) with Expo Router. It talks to the API in `../server` under `/api/v1`.

## Run it (PowerShell)
```
cd mobile
npm install
npm run typecheck
npm run dev
```
`npm run dev` starts Expo and shows a QR code. Install **Expo Go** on your phone, scan the code, and the app opens.

### Connecting to the API server
The app reads `EXPO_PUBLIC_API_URL`. Copy `.env.example` to `.env` and set it:
- iOS simulator: `http://localhost:4000`
- Android emulator: `http://10.0.2.2:4000`
- Real phone: `http://YOUR-PC-LAN-IP:4000` (same Wi-Fi; find the IP with `ipconfig`, "IPv4 Address")
Restart `npm run dev` after changing `.env`. The Profile tab shows which server the app is using.

## Folder layout
```
mobile/
  app.config.ts              Expo settings, plugins, permission texts
  .env.example               EXPO_PUBLIC_API_URL
  app/                       screens (every file is a route; (group) folders add no address)
    _layout.tsx              root: AuthProvider + AuthGate (signed-in vs signed-out)
    index.tsx                entry redirect
    (auth)/                  login.tsx, register.tsx
    (tabs)/                  home.tsx, explore.tsx, hunts.tsx, profile.tsx
  src/
    lib/api.ts               the ONLY place that calls the API (typed errors, silent token refresh, timeouts)
    lib/auth.tsx             session state: useAuth() -> login, register, logout
    lib/storage.ts           encrypted refresh-token storage (Keychain / Keystore)
    lib/theme.ts             colours (light/dark), spacing, radius
    components/ui.tsx        Screen, AppText, Button, TextField, Card, ErrorBanner, Badge, LoadingScreen
```

## Security rules
- The refresh token is stored ONLY with `expo-secure-store` (`src/lib/storage.ts`). Never use AsyncStorage for secrets.
- The access token lives in memory only.
- Every API call goes through `src/lib/api.ts`. No raw `fetch()` in screens.
- `EXPO_PUBLIC_` variables are bundled into the app and are public. No secrets.
- Location is read only after the user taps a button, with the permission text from `app.config.ts`.
- Do not commit `.env`, signing keys or certificates (see `.gitignore`).

## Status
Foundation only: sign in, create account, tabs, "find my location", profile with sign out. Marks, photos, trails, hunts, chat,
the "I am lost" button and admin screens arrive as the server modules are built.

<!--
FILE: mobile/README.md
End of file
-->