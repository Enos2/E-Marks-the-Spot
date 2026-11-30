/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/marks-new.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "Mark a spot" page (/marks/new): where a member records a place they have been, with photos and an optional footstep trail.
 *
 * DETAILED EXPLANATION:
 *   WHAT HAPPENS WHEN THE MEMBER PRESSES "Save mark"
 *     1. The mark (location, story, privacy choices and the recorded trail, if any) is sent to the server and created.
 *     2. Each chosen photo is uploaded one by one: the server signs the upload, the picture goes straight to Cloudinary, then the server is told to
 *        attach it. A progress line shows "Uploading photo 2 of 3". If a photo fails the mark is still saved and the next page says which failed.
 *     3. The member is taken to the new mark's page.
 *   DEFAULTS: marks start with the member's own default visibility from their settings (private unless they changed it). The form is rebuilt once
 *   that default has loaded, so the right choice is already selected.
 *   The page appears in the top menu as "＋ Mark" through its `route` object (lib/page-registry.ts).
 *
 * CONNECTS TO: components/MarkForm.tsx, components/PhotoTools.tsx (PhotoPicker), components/TrailRecorder.tsx, lib/endpoints.ts.
 *
 * AI NOTE: Never block the mark on a failed photo; the mark is the important part and photos can be added later from the mark page.
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import MarkForm, { buildCreateInput, emptyValues, type MarkFormValues } from "../components/MarkForm";
import { PhotoPicker } from "../components/PhotoTools";
import TrailRecorder from "../components/TrailRecorder";
import { PageHeader, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import { marksApi, uploadMarkPhoto, usersApi, type TrailPoint } from "../lib/endpoints";
import { useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";

export const route: PageRoute = { path: "/marks/new", access: "auth", title: "Mark a spot", nav: { label: "＋ Mark", order: 15 } };

export default function NewMarkPage() {
  const navigate = useNavigate();
  const me = useAsync(() => usersApi.me(), []);
  const meta = useAsync(() => marksApi.meta(), []);
  const [files, setFiles] = useState<File[]>([]);
  const [trail, setTrail] = useState<TrailPoint[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (me.loading && !me.data) return <Spinner label="Getting ready..." />;

  async function save(values: MarkFormValues) {
    setError(null);
    setBusy(true);
    try {
      const { mark } = await marksApi.create(buildCreateInput(values, trail));
      const failed: string[] = [];
      for (let i = 0; i < files.length; i++) {
        setProgress(`Uploading photo ${i + 1} of ${files.length}...`);
        try {
          await uploadMarkPhoto(mark.id, files[i]!);
        } catch {
          failed.push(files[i]!.name);
        }
      }
      navigate(`/marks/${mark.id}`, {
        state: failed.length > 0 ? { notice: `Your mark was saved, but these photos could not be uploaded: ${failed.join(", ")}. You can add them from the mark page.` } : undefined,
      });
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <>
      <PageHeader title="Mark a spot" subtitle="Keep the memory of a place you have been." />
      <div className="card">
        <MarkForm
          key={me.data?.user.defaultVisibility ?? "loading"}
          initial={emptyValues(me.data?.user.defaultVisibility ?? "private")}
          busy={busy}
          error={error}
          submitLabel={progress ?? "Save mark"}
          onSubmit={(values) => void save(values)}
          trailAvailable={trail.length >= 2}
        >
          <PhotoPicker files={files} onChange={setFiles} max={meta.data?.limits.photosPerMark ?? 10} disabled={busy} />
          <TrailRecorder points={trail} onChange={setTrail} />
        </MarkForm>
      </div>
    </>
  );
}

// File: web/src/pages/marks-new.page.tsx
// End of file