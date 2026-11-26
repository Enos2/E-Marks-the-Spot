/**
 * File: server/src/db/seed-super-admin.ts
 * Purpose: One-off CLI script ("npm run seed:admin") that creates the FIRST super_admin account from SEED_ADMIN_* env vars.
 *          After it succeeds, remove SEED_ADMIN_PASSWORD from .env. Further admins are created by a super admin through the API.
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: This is the only place an admin is created without an existing admin. Do not expose this logic over HTTP.
 */
import { env, logger } from "../config/config";
import { closePool, query } from "./database";
import { checkPasswordPolicy, hashPassword } from "../security/security-core";

async function main(): Promise<void> {
  const { SEED_ADMIN_EMAIL: email, SEED_ADMIN_USERNAME: username, SEED_ADMIN_PASSWORD: password } = env;

  if (!email || !username || !password) {
    throw new Error("Set SEED_ADMIN_EMAIL, SEED_ADMIN_USERNAME and SEED_ADMIN_PASSWORD in server/.env first.");
  }

  const policyError = checkPasswordPolicy(password, { email, username });
  if (policyError) throw new Error(`Seed password rejected: ${policyError}`);

  const existing = await query("SELECT 1 FROM users WHERE email = $1 OR username = $2", [email, username]);
  if (existing.rowCount && existing.rowCount > 0) {
    logger.warn("A user with that email or username already exists. Nothing was changed.");
    return;
  }

  const role = await query<{ id: number }>("SELECT id FROM roles WHERE name = 'super_admin'");
  const roleId = role.rows[0]?.id;
  if (!roleId) throw new Error("Roles are not seeded. Run 'npm run migrate' first.");

  const passwordHash = await hashPassword(password);
  await query(
    `INSERT INTO users (email, username, display_name, password_hash, role_id, email_verified_at)
     VALUES ($1, $2, $3, $4, $5, now())`,
    [email, username, "Super Admin", passwordHash, roleId],
  );

  logger.info({ email, username }, "Super admin created. Remove SEED_ADMIN_PASSWORD from .env now.");
}

main()
  .then(() => closePool())
  .then(() => process.exit(0))
  .catch(async (err) => {
    logger.error({ err: err instanceof Error ? err.message : err }, "Seeding failed");
    await closePool().catch(() => undefined);
    process.exit(1);
  });

// File: server/src/db/seed-super-admin.ts
// End of file