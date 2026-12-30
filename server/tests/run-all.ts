/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/run-all.ts
 * STATUS: UPDATED FILE - adds the English and Swahili interface tests.
 *
 * PURPOSE:
 *   The single entry point that runs every automated test of the server.
 *
 * DETAILED EXPLANATION:
 *   Run from the server folder:  npx tsx tests/run-all.ts
 *   It imports each test file (node:test registers the tests when a file is imported) and, when everything has finished, closes the database connection pool so the process can exit.
 *   The unit tests always run. The database tests run only when the environment variable TEST_DB is "yes" (see docs/TESTING.md). The exit code is 0 when all tests pass and
 *   1 when any fails, so this can be used in an automatic check (the GitHub workflow .github/workflows/ci.yml does exactly that).
 *
 * AI NOTE: Add every new test file to the import list below. Keep the closePool() hook, or the process will hang on the open database connection.
 */
import { after } from "node:test";
import { closePool } from "../src/db/database";

import "./unit/security.test";
import "./unit/geo-and-pagination.test";
import "./unit/mark-privacy.test";
import "./unit/ranking.test";
import "./unit/jobs.test";
import "./unit/payments.test";
import "./unit/reliability.test";
import "./unit/business.test";
import "./unit/alerts.test";
import "./unit/invite-codes.test";
import "./unit/page-pattern.test";
import "./unit/i18n.test";
import "./db/visibility.test";
import "./db/collections.test";
import "./db/api-privacy.test";
import "./db/feed.test";
import "./db/feed-signals.test";
import "./db/insights-suggest.test";
import "./db/jobs.test";
import "./db/payments.test";
import "./db/reliability.test";
import "./db/business.test";
import "./db/alerts.test";
import "./db/business-images.test";
import "./db/launch.test";
import "./db/onboarding.test";
import "./db/client-errors.test";
import "./db/media-garbage.test";

after(async () => {
  await closePool();
});

// File: server/tests/run-all.ts
// End of file