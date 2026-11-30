/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/shared-mark.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The page that opens when someone follows a SHARE LINK (/s/<token>) created by a mark's owner. Anyone with the link can see that one mark, with
 *   or without an account.
 *
 * DETAILED EXPLANATION:
 *   - The page asks the server to open the link. If the link is valid (not revoked, not expired, the mark not deleted or moderated) the mark is
 *     shown read-only with the same layout as the mark page, plus a friendly invitation to create an account.
 *   - If the link is invalid or expired, the server answers "not found" and the page says so, without revealing anything about the mark.
 *   - The owner's "hide exact location" choice still applies: visitors see only an approximate area.
 *   - Likes, comments and the trail are not part of a shared view; the visitor can open the full mark page only if the mark is visible to them anyway.
 *
 * CONNECTS TO: lib/endpoints.ts (marksApi.shared), components/MarkBody.tsx, components/ui.tsx.
 *
 * AI NOTE: Keep this page public (access "public"). Do not add any action that changes data.
 */
import { Link, useParams } from "react-router-dom";
import MarkBody from "../components/MarkBody";
import { EmptyState, Notice, Spinner } from "../components/ui";
import { useAuth } from "../lib/auth";
import { marksApi } from "../lib/endpoints";
import { useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";

export const route: PageRoute = { path: "/s/:token", access: "public", title: "Shared mark" };

export default function SharedMarkPage() {
  const { token = "" } = useParams();
  const { status } = useAuth();
  const shared = useAsync(() => marksApi.shared(token), [token]);

  if (shared.loading && !shared.data) return <Spinner label="Opening the shared mark..." />;
  if (shared.error || !shared.data) {
    return (
      <EmptyState
        icon="🔗"
        title="This link does not work"
        action={
          <Link to="/" className="btn btn-primary">
            Go to Home
          </Link>
        }
      >
        The link may have expired or been switched off by its owner.
      </EmptyState>
    );
  }

  const mark = shared.data.mark;
  return (
    <div className="stack">
      <Notice kind="info">
        {mark.owner.displayName} shared this mark with you.
        {status !== "authenticated" ? (
          <>
            {" "}
            <Link to="/register">Create an account</Link> to start marking your own spots.
          </>
        ) : null}
      </Notice>
      <MarkBody mark={mark} />
    </div>
  );
}

// File: web/src/pages/shared-mark.page.tsx
// End of file