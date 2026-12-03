/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/hunt-new.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "Create a hunt" page (/hunts/new).
 *
 * DETAILED EXPLANATION:
 *   The member fills in the hunt's details (see components/hunts/HuntForm.tsx). When saved, the hunt is created as a DRAFT with the member as its creator, and the member is taken
 *   to the hunt page where they add checkpoints (with a map and AI clue ideas) and then start the hunt. The server's safety notice (do not use private land, protected areas, roads,
 *   cliffs or water) is shown at the top. A member can have up to 20 hunts.
 *
 * CONNECTS TO: components/hunts/HuntForm.tsx, lib/endpoints.ts (huntsApi.meta / create).
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import HuntForm, { buildCreateHuntInput, emptyHuntValues, type HuntFormValues } from "../components/hunts/HuntForm";
import { PageHeader } from "../components/ui";
import { describeError } from "../lib/api";
import { huntsApi } from "../lib/endpoints";
import { useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";

export const route: PageRoute = { path: "/hunts/new", access: "auth", title: "Create a hunt" };

export default function NewHuntPage() {
  const navigate = useNavigate();
  const meta = useAsync(() => huntsApi.meta(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(values: HuntFormValues) {
    setError(null);
    setBusy(true);
    try {
      const { hunt } = await huntsApi.create(buildCreateHuntInput(values));
      navigate(`/hunts/${hunt.id}`, { replace: true });
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Create a treasure hunt" subtitle="Set it up, add checkpoints, then start the game." />
      <div className="card">
        <HuntForm initial={emptyHuntValues()} busy={busy} error={error} submitLabel="Create hunt" {...(meta.data ? { safetyNotice: meta.data.safetyNotice } : {})} onSubmit={(v) => void save(v)} />
      </div>
    </>
  );
}

// File: web/src/pages/hunt-new.page.tsx
// End of file