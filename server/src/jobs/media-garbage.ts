/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/jobs/media-garbage.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Deletes picture files from the cloud (Cloudinary) when nothing in the database points to them any more.
 *
 * DETAILED EXPLANATION:
 *   The queue media_garbage is filled by database triggers whenever a row of mark_media or business_media is deleted (see migration 016). Every 15 minutes this job takes up to 50 ids, then:
 *     1. If photo storage (Cloudinary) is not configured on this server, it does nothing and leaves the queue as it is (nothing is lost; it will be processed when Cloudinary is configured).
 *     2. SAFETY NET: any id that is still used by a mark_media or business_media row is NOT destroyed (for example a row that was deleted and created again with the same file). It is simply removed from the queue.
 *     3. The rest are deleted from Cloudinary (modules/media/media.ts destroyCloudinaryAssets, which never throws) and removed from the queue.
 *   KNOWN LIMIT: destroyCloudinaryAssets does not report failures, so a file whose deletion failed at that moment is forgotten by the queue. A rare leftover file costs a little storage, not privacy-visible
 *   data (the address of a deleted file is not reachable through the app). If this matters, add a result check to destroyCloudinaryAssets.
 *
 * CONNECTS TO: db table media_garbage (migration 016), modules/media/media.ts (destroyCloudinaryAssets), jobs/jobs.ts (the "media-garbage" job).
 *
 * AI NOTE: Keep the "still in use" safety net before any destroy call. Never queue or destroy an id that is referenced.
 */
import { cloudinaryEnabled } from "../config/config";
import { query } from "../db/database";
import { destroyCloudinaryAssets } from "../modules/media/media";

export interface GarbageResult {
  waiting: number;
  destroyed: number;
  keptInUse: number;
  skipped: string | null;
}

export async function runMediaGarbage(limit = 50): Promise<GarbageResult> {
  if (!cloudinaryEnabled) {
    const waiting = await query<{ n: number }>("SELECT count(*)::int AS n FROM media_garbage");
    return { waiting: waiting.rows[0]?.n ?? 0, destroyed: 0, keptInUse: 0, skipped: "photo storage is not configured" };
  }

  const batch = await query<{ public_id: string }>("SELECT public_id FROM media_garbage ORDER BY queued_at LIMIT $1", [Math.min(Math.max(limit, 1), 200)]);
  const ids = batch.rows.map((r) => r.public_id);
  if (ids.length === 0) return { waiting: 0, destroyed: 0, keptInUse: 0, skipped: null };

  const inUse = await query<{ public_id: string }>(
    "SELECT public_id FROM mark_media WHERE public_id = ANY($1::text[]) UNION SELECT public_id FROM business_media WHERE public_id = ANY($1::text[])",
    [ids],
  );
  const keep = new Set(inUse.rows.map((r) => r.public_id));
  const toDestroy = ids.filter((id) => !keep.has(id));

  await destroyCloudinaryAssets(toDestroy);
  await query("DELETE FROM media_garbage WHERE public_id = ANY($1::text[])", [ids]);

  const left = await query<{ n: number }>("SELECT count(*)::int AS n FROM media_garbage");
  return { waiting: left.rows[0]?.n ?? 0, destroyed: toDestroy.length, keptInUse: keep.size, skipped: null };
}

// File: server/src/jobs/media-garbage.ts
// End of file