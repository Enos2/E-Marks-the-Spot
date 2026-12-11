/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/test-helpers.ts
 * STATUS: UPDATED FILE - cleanup() now also removes emails queued for the reserved test domain (test.invalid), so a receipt or summary created during a test never lingers in the email queue.
 *
 * PURPOSE:
 *   Small helpers shared by the database tests: create temporary members, marks, follows, blocks and collections, and remove them again.
 *
 * DETAILED EXPLANATION:
 *   - RUN_DB is true only when the environment variable TEST_DB is "yes" (the database tests are opt-in; see server/tests/README.md).
 *   - Every test member gets a username starting with "zt_" and an email at the reserved domain test.invalid, so test data can never be mistaken for a real member.
 *   - cleanup(users) deletes the members; the database removes their marks, follows, blocks, collections and reports by cascade. Emails queued for @test.invalid addresses are deleted too.
 *   - The helpers insert rows directly with SQL (no passwords or tokens), because these tests check the DATABASE RULES, not the sign-in flow.
 *
 * AI NOTE: Always call cleanup() in an `after` hook, even when a test fails.
 */
import { randomUUID } from "node:crypto";
import { query } from "../../src/db/database";

export const RUN_DB = process.env["TEST_DB"] === "yes";

export interface TestUser {
  id: string;
  username: string;
}

export async function createUser(label: string, status: "active" | "suspended" | "banned" | "deleted" = "active"): Promise<TestUser> {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
  const username = `zt_${label.slice(0, 10)}_${suffix}`;
  const role = await query<{ id: number }>("SELECT id FROM roles WHERE name = 'user'");
  const roleId = role.rows[0]?.id;
  if (roleId === undefined) throw new Error("The 'user' role does not exist: run the migrations first.");
  const result = await query<{ id: string }>(
    `INSERT INTO users (email, username, display_name, password_hash, role_id, status)
     VALUES ($1, $2, $3, 'not-a-real-hash', $4, $5) RETURNING id`,
    [`${username}@test.invalid`, username, `Test ${label}`.slice(0, 60), roleId, status],
  );
  return { id: result.rows[0]!.id, username };
}

export interface MarkOptions {
  visibility?: "private" | "friends" | "public";
  hideExact?: boolean;
  deleted?: boolean;
  moderation?: "ok" | "hidden" | "removed";
  lat?: number;
  lng?: number;
  title?: string;
  placeName?: string;
}

export async function createMark(ownerId: string, options: MarkOptions = {}): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO marks (owner_id, title, location, visibility, hide_exact_location, moderation_status, deleted_at, place_name)
     VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography, $5, $6, $7, $8, $9) RETURNING id`,
    [
      ownerId,
      options.title ?? "Test mark",
      options.lng ?? 36.8219,
      options.lat ?? -1.2921,
      options.visibility ?? "private",
      options.hideExact ?? false,
      options.moderation ?? "ok",
      options.deleted ? new Date() : null,
      options.placeName ?? null,
    ],
  );
  return result.rows[0]!.id;
}

/** `follower` follows `followee` (accepted). */
export async function follow(follower: string, followee: string): Promise<void> {
  await query("INSERT INTO follows (follower_id, followee_id, status) VALUES ($1, $2, 'accepted') ON CONFLICT DO NOTHING", [follower, followee]);
}

/** Both follow each other = friends. */
export async function befriend(a: string, b: string): Promise<void> {
  await follow(a, b);
  await follow(b, a);
}

export async function block(blocker: string, blocked: string): Promise<void> {
  await query("INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [blocker, blocked]);
}

export async function createCollection(
  ownerId: string,
  options: { visibility?: "private" | "friends" | "public"; moderation?: "ok" | "hidden" | "removed"; title?: string } = {},
): Promise<string> {
  const result = await query<{ id: string }>(
    "INSERT INTO collections (owner_id, title, visibility, moderation_status) VALUES ($1, $2, $3, $4) RETURNING id",
    [ownerId, options.title ?? "Test collection", options.visibility ?? "private", options.moderation ?? "ok"],
  );
  return result.rows[0]!.id;
}

export async function addToCollection(collectionId: string, markId: string): Promise<void> {
  await query("INSERT INTO collection_marks (collection_id, mark_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [collectionId, markId]);
}

export async function cleanup(users: TestUser[]): Promise<void> {
  // Emails queued for test members (receipts, summaries) must not linger or be sent to a real provider later.
  await query("DELETE FROM email_outbox WHERE to_email LIKE '%@test.invalid'").catch(() => undefined);
  if (users.length === 0) return;
  await query("DELETE FROM users WHERE id = ANY($1::uuid[])", [users.map((u) => u.id)]);
}

// File: server/tests/db/test-helpers.ts
// End of file