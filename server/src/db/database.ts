/**
 * File: server/src/db/database.ts
 * Purpose: Neon/Postgres connection pool, parameterised query helper, transaction helper, health check,
 *          and the SQL migration runner (also usable as a CLI: "npm run migrate").
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: ALWAYS use parameters ($1, $2...) - never build SQL by concatenating user input (SQL injection).
 *          NEVER edit a migration file that has already been applied. Add a new numbered file in server/db/migrations instead.
 *          Multi-step writes that must succeed together MUST use withTransaction().
 */
import fs from "node:fs";
import path from "node:path";
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
import { env, logger } from "../config/config";

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

pool.on("error", (err) => {
  logger.error({ err }, "Unexpected error on idle database client");
});

/** Run one parameterised query. */
export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params);
}

/** Run several queries atomically. Rolls back automatically if the callback throws. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      logger.error({ err: rollbackErr }, "Rollback failed");
    }
    throw err;
  } finally {
    client.release();
  }
}

/** True when the database answers a trivial query. Used by /health. */
export async function pingDatabase(): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch (err) {
    logger.error({ err }, "Database ping failed");
    return false;
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}

/**
 * Applies every .sql file in server/db/migrations (sorted by filename) that has not been applied yet.
 * Each file runs inside its own transaction and is recorded in schema_migrations.
 * Path works from both src/db (tsx) and dist/db (compiled) because both are two levels below server/.
 */
export async function runMigrations(): Promise<string[]> {
  const dir = path.resolve(__dirname, "../../db/migrations");
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename   TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const applied = await pool.query<{ filename: string }>("SELECT filename FROM schema_migrations");
  const done = new Set(applied.rows.map((r) => r.filename));
  const newlyApplied: string[] = [];

  for (const file of files) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    logger.info({ file }, "Applying migration");
    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
    });
    newlyApplied.push(file);
  }

  logger.info({ applied: newlyApplied }, newlyApplied.length ? "Migrations complete" : "Database already up to date");
  return newlyApplied;
}

// CLI entry: "npm run migrate"
if (require.main === module && process.argv[2] === "migrate") {
  runMigrations()
    .then(() => closePool())
    .then(() => process.exit(0))
    .catch((err) => {
      logger.error({ err }, "Migration failed");
      process.exit(1);
    });
}

// File: server/src/db/database.ts
// End of file