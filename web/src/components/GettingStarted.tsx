/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/GettingStarted.tsx
 * STATUS: UPDATED FILE - shown in English or Kiswahili. The step titles and hints come from the server in English and are matched to the Swahili dictionary by their exact English text.
 *
 * PURPOSE:
 *   The "Getting started" card on the Home page: a short checklist that helps a new member set up the things that make the app useful and safe.
 *
 * DETAILED EXPLANATION:
 *   - The steps come from the server and are ticked from what the member really did (verify your email, mark your first spot, add an emergency contact, follow someone, pick what you enjoy, add a photo
 *     or a few words to your profile, and the optional two-factor sign-in). Each undone step has a short hint and a button that goes to the right page.
 *   - A progress bar shows how many are done. The member can hide the card with "Hide"; the choice is remembered in this browser only. When every required step is done the card disappears by itself.
 *   - If the server cannot be reached, nothing is shown.
 *   - TRANSLATION: if the English text of a step is changed on the server (server/src/modules/onboarding/onboarding.ts), the same text must be changed in lib/i18n-sw.ts, otherwise the step stays English.
 *
 * CONNECTS TO: lib/onboarding-api.ts, lib/auth.tsx, lib/i18n.tsx, lib/hooks.ts; mounted on pages/home.page.tsx.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useAsync } from "../lib/hooks";
import { useI18n } from "../lib/i18n";
import { onboardingApi } from "../lib/onboarding-api";

function dismissedKey(userId: string | undefined): string {
  return `emts_getting_started_hidden_${userId ?? "anon"}`;
}

export default function GettingStarted() {
  const { user } = useAuth();
  const { t } = useI18n();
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
    <section className="card settings-card" aria-label={t("Getting started")}>
      <div className="spread">
        <h2 style={{ margin: 0 }}>{t("Getting started")}</h2>
        <button type="button" className="btn btn-ghost" onClick={hide}>
          {t("Hide")}
        </button>
      </div>
      <div className="progress" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={t("Getting started progress")}>
        <span style={{ width: `${percent}%` }} />
      </div>
      <span className="muted small">{t("{done} of {total} done", { done: data.doneCount, total: data.total })}</span>
      {data.steps.map((step) => (
        <div className="settings-row" key={step.id}>
          <div>
            <strong>
              {step.done ? "✅" : "⬜"} {t(step.title)}
              {step.optional ? <span className="muted small"> {t("(optional)")}</span> : null}
            </strong>
            {!step.done ? <div className="muted small">{t(step.hint)}</div> : null}
          </div>
          {!step.done ? (
            <Link to={step.href} className="btn btn-secondary">
              {t("Do it")}
            </Link>
          ) : null}
        </div>
      ))}
    </section>
  );
}

// File: web/src/components/GettingStarted.tsx
// End of file