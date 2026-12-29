/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/ErrorBoundary.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Catches a crash while a page is being drawn and shows a friendly recovery screen instead of a blank white page, and reports the crash to the team.
 *
 * DETAILED EXPLANATION:
 *   - Wraps the whole app (see main.tsx). If anything below it throws while drawing, the screen says "Something went wrong" and offers: Try again (draws the page again), Reload the page, and a link
 *     to Support. It also says that the team was told automatically (the report holds no personal data: only the type of the error, a cleaned message and the kind of page).
 *   - The recovery screen uses plain styles and plain links ON PURPOSE, so it still works when the app's own styles or router are what failed.
 *   - It does not catch errors inside event handlers or async code: those are caught by the global listeners in lib/client-errors.ts.
 *
 * CONNECTS TO: lib/client-errors.ts, main.tsx.
 *
 * AI NOTE: Keep this fallback free of hooks, router components and anything that could fail again.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportClientError } from "../lib/client-errors";

interface State {
  failed: boolean;
}

export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    reportClientError("render", error);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const box = { maxWidth: 520, margin: "12vh auto", padding: 24, fontFamily: "system-ui, sans-serif", lineHeight: 1.5, textAlign: "center" as const };
    const button = { padding: "10px 16px", borderRadius: 8, border: "1px solid #c9b79c", background: "#fff", cursor: "pointer", font: "inherit", margin: 4 };
    return (
      <div role="alert" style={box}>
        <div style={{ fontSize: 48 }} aria-hidden="true">
          🧭
        </div>
        <h1 style={{ fontSize: "1.4rem" }}>Something went wrong</h1>
        <p>Sorry about that. The page could not be shown. The team has been told automatically (no personal details are sent).</p>
        <p>
          <button type="button" style={{ ...button, background: "#e9a236", borderColor: "#e9a236", fontWeight: 700 }} onClick={() => this.setState({ failed: false })}>
            Try again
          </button>
          <button type="button" style={button} onClick={() => window.location.reload()}>
            Reload the page
          </button>
        </p>
        <p>
          <a href="/support">Contact support</a> · <a href="/">Go to the home page</a>
        </p>
      </div>
    );
  }
}

// File: web/src/components/ErrorBoundary.tsx
// End of file