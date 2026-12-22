/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/GettingStarted.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "Getting started" card on the Home page: a short checklist that helps a new member set up the things that make the app useful and safe.
 *
 * DETAILED EXPLANATION:
 *   - The steps come from the server and are ticked from what the member really did (verify your email, mark your first spot, add an emergency contact, follow someone, pick what you enjoy, add a photo
 *     or a few words to your profile, and the optional two-factor sign-in). Each undone step has a short hint and a button that goes to the right page.
 *   - A progress bar shows how many are done. The member can hide the card with "Hide"; the choice is remembered in this browser only. When every required step is done the card disappears by itself.
 *   - If the server cannot be reached, nothing is shown.
 *
 * CONNECTS TO: lib/onboarding-api.ts, lib/auth.tsx, lib/hooks.ts, components/Icon.tsx; mounted on pages/home.page.tsx.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useAsync } from "../lib/hooks";
import { onboardingApi } from "../lib/onboarding-api";

function dismissedKey(userId: string | undefined): string {
  return `emts_getting_started_hidden_${userId ?? "anon"}`;
}

export default function GettingStarted() {
  const { user } = useAuth();
  const checklist = useAsync(() => onboardingApi.get(), []);
  const [hidden, setHidden] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(dismissedKey(user?.id)) === "1";
    } catch {
      return false;
    }
  });

  const data = checklist.data;
  if (!data || hidden) return null;
  const required = data.steps.filter((s) => !s.optional);
  if (required.every((s) => s.done)) return null;

  function hide() {
    setHidden(true);
    try {
      window.localStorage.setItem(dismissedKey(user?.id), "1");
    } catch {
      // The choice just will not be remembered.
    }
  }

  const percent = Math.round((data.doneCount / data.total) * 100);

  return (
    <section className="card settings-card" aria-label="Getting started">
      <div className="spread">
        <h2 style={{ margin: 0 }}>Getting started</h2>
        <button type="button" className="btn btn-ghost" onClick={hide}>
          Hide
        </button>
      </div>
      <div className="progress" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Getting started progress">
        <span style={{ width: `${percent}%` }} />
      </div>
      <span className="muted small">
        {data.doneCount} of {data.total} done
      </span>
      {data.steps.map((step) => (
        <div className="settings-row" key={step.id}>
          <div>
            <strong>
              {step.done ? "✅" : "⬜"} {step.title}
              {step.optional ? <span className="muted small"> (optional)</span> : null}
            </strong>
            {!step.done ? <div className="muted small">{step.hint}</div> : null}
          </div>
          {!step.done ? (
            <Link to={step.href} className="btn btn-secondary">
              Do it
            </Link>
          ) : null}
        </div>
      ))}
    </section>
  );
}

// File: web/src/components/GettingStarted.tsx
// End of file