/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/run-all.ts
 * STATUS: UPDATED FILE - adds the feed-signals database tests (impression counters and search privacy).
 *
 * PURPOSE:
 *   The single entry point that runs every automated test of the server.
 *
 * DETAILED EXPLANATION:
 *   Run from the server folder:  npx tsx tests/run-all.ts
 *   It imports each test file (node:test registers the tests when a file is imported) and, when everything has finished, closes the database connection pool so the process can exit.
 *   The unit tests always run. The database tests run only when the environment variable TEST_DB is "yes" (see server/tests/README.md). The exit code is 0 when all tests pass and
 *   1 when any fails, so this can later be used in an automatic check (CI) before every release.
 *
 * AI NOTE: Add every new test file to the import list below. Keep the closePool() hook, or the process will hang on the open database connection.
 */
import { after } from "node:test";
import { closePool } from "../src/db/database";

import "./unit/security.test";
import "./unit/geo-and-pagination.test";
import "./unit/mark-privacy.test";
import "./unit/ranking.test";
import "./db/visibility.test";
import "./db/collections.test";
import "./db/api-privacy.test";
import "./db/feed.test";
import "./db/feed-signals.test";

after(async () => {
  await closePool();
});

// File: server/tests/run-all.ts
// End of file