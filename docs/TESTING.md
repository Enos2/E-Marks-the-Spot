<!--
  PROJECT: E Marks the Spot
  FILE: docs/TESTING.md
  STATUS: NEW FILE

  PURPOSE:
    How to check that the project really works: the one-command check (verify.ps1), how to run the database tests safely on a Neon branch, how to smoke test a running or deployed server, and how to read the results.

  DETAILED EXPLANATION:
    This is Gate A of docs/LAUNCH_READINESS.md. Do it before adding more features and after every big change.
-->

# Testing E Marks the Spot

## 1. The quick check (2 to 5 minutes)
From the repository root, in the VS Code terminal:
```powershell
powershell -ExecutionPolicy Bypass -File .\verify.ps1
```
It runs the server and web type checks, the unit tests and the doctor, and writes `verify-report.txt`. Paste that file to your developer or assistant (copy with `Get-Content .\verify-report.txt | Set-Clipboard`). Anything marked FAIL is a real problem to fix; WARN lines in the doctor are advice.

## 2. The database tests (the privacy tests): once, on a Neon BRANCH
These tests prove the rules that protect people: a private mark stays private, hidden locations stay hidden, blocked people cannot see you, payments are credited once, and so on. They create temporary test members (names start with `zt_`) and delete them afterwards, so NEVER run them on live data.
1. In the Neon dashboard open your project, then Branches, and create a branch (from the main branch). Copy the connection string of the branch (the direct one, with `sslmode=verify-full`).
2. In the VS Code terminal, set it for THIS terminal window only (this overrides server/.env and is forgotten when you close the window):
   ```powershell
   $env:DATABASE_URL = "paste the branch connection string"
   cd server
   npm run migrate
   cd ..
   powershell -ExecutionPolicy Bypass -File .\verify.ps1 -WithDatabase
   ```
3. The script shows the database host and asks you to type YES. Check that the host is the branch.
4. When finished, close that terminal window (or run `Remove-Item Env:DATABASE_URL`). Delete the branch in Neon if you like.

## 3. The smoke test of a running server
Start the server in one terminal (`npm run dev` in `server`), then in another:
```powershell
powershell -ExecutionPolicy Bypass -File .\verify.ps1 -Smoke
```
or only the smoke test:
```powershell
cd server
npx tsx scripts/smoke.ts
```
For a deployed server: `$env:SMOKE_BASE_URL = "https://api.your-domain.example"` first (or `-Smoke -BaseUrl https://api.your-domain.example`). It sends harmless GET requests and checks that every route group is mounted, that protected routes answer 401 (not 500), and that security headers and CORS are right. Run it after every deployment.

## 4. Reading the results
- `[FAIL]` or `not ok`: a real problem. Paste the report; do not try to guess.
- A test "skipped": the database tests were not enabled (normal without `-WithDatabase`), or Cloudinary is not configured for the picture tests.
- The doctor's `[WARN]` lines are advice (for example email in console mode, or payments simulated).
- A failing test can mean the TEST is wrong, not the app: tests were written without running against your database, so a first run may show a few mismatches. That is normal and is exactly why you run them.

## 5. After a fix
Run `verify.ps1` again. The goal is all PASS, then the database tests, then the smoke test on the deployed server. Tick the gates in `docs/LAUNCH_READINESS.md` as each one turns green.

<!--
  File: docs/TESTING.md
  End of file
-->