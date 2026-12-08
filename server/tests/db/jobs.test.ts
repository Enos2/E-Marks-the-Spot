/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/db/jobs.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Database tests for the background jobs: the daily roll-up of feed counters, the cleanup, the one-at-a-time lock, the weekly summary's recipients, and Insights reading the daily totals.
 *
 * DETAILED EXPLANATION:
 *   ROLL-UP: two hourly rows on the same Nairobi day three days ago become ONE daily row with the summed numbers; the current (unfinished) day is NOT rolled up; running the job again
 *   changes nothing (idempotent).
 *   CLEANUP: an hourly row older than 30 days is deleted, one older than 15 days that is already rolled up is deleted, one older than 15 days that is NOT rolled up is kept (so no data is lost
 *   if the roll-up was late), and recent rows are kept.
 *   LOCK: a 'running' row makes a second run answer "skipped"; a 'running' row older than 30 minutes is treated as abandoned and the job runs.
 *   DIGEST RECIPIENTS: only enabled + active + verified + not-sent-this-week members are selected; the composed email reports the numbers and a quiet member gets nothing.
 *   INSIGHTS: a daily total from 20 days ago appears in a 30-day overview but not in a 14-day one.
 *   Skipped unless TEST_DB=yes (see server/tests/README.md).
 *
 * CONNECTS TO: src/jobs/*, src/modules/insights/insights.ts, tests/db/test-helpers.ts.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { query } from "../../src/db/database";
import { composeDigest, selectDigestRecipients } from "../../src/jobs/digest";
import { getJob } from "../../src/jobs/jobs";
import { runJob, type JobDefinition } from "../../src/jobs/runner";
import { buildOverview } from "../../src/modules/insights/insights";
import { RUN_DB, cleanup, createMark, createUser, type TestUser } from "./test-helpers";

const TZ = "Africa/Nairobi";
/** Local (Nairobi) time N days ago at the given hour, as a timestamptz expression. */
const localHour = (daysAgo: number, hour: number): string =>
  `((date_trunc('day', now() AT TIME ZONE '${TZ}') - interval '${daysAgo} days' + interval '${hour} hours') AT TIME ZONE '${TZ}')`;

describe("feed roll-up and cleanup (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let mark = "";
  let oldMarkA = "";
  let oldMarkB = "";

  before(async () => {
    const owner = await createUser("owner");
    users.push(owner);
    mark = await createMark(owner.id, { visibility: "public" });
    oldMarkA = await createMark(owner.id, { visibility: "public" });
    oldMarkB = await createMark(owner.id, { visibility: "public" });

    await query(`INSERT INTO mark_feed_hourly (mark_id, hour, impressions, opens) VALUES ($1, ${localHour(3, 10)}, 5, 1), ($1, ${localHour(3, 11)}, 7, 2)`, [mark]);
    await query("INSERT INTO mark_feed_hourly (mark_id, hour, impressions, opens) VALUES ($1, date_trunc('hour', now()), 99, 9)", [mark]);
  });

  after(async () => {
    await cleanup(users);
  });

  it("rolls complete days into one daily row, not the current day, and is idempotent", async () => {
    const job = getJob("feed-rollup")!;
    await job.run(new Date());
    await job.run(new Date());
    const rows = await query<{ impressions: number; opens: number }>("SELECT impressions, opens FROM mark_feed_daily WHERE mark_id = $1", [mark]);
    assert.equal(rows.rowCount, 1, "only the finished day");
    assert.deepEqual(rows.rows[0], { impressions: 12, opens: 3 });
  });

  it("deletes what is old and rolled up, keeps what is not rolled up yet", async () => {
    await query(`INSERT INTO mark_feed_hourly (mark_id, hour, impressions, opens) VALUES ($1, now() - interval '40 days', 1, 0)`, [oldMarkA]);
    await query(`INSERT INTO mark_feed_hourly (mark_id, hour, impressions, opens) VALUES ($1, ${localHour(16, 10)}, 2, 0)`, [oldMarkA]);
    await query(`INSERT INTO mark_feed_daily (mark_id, day, impressions, opens) VALUES ($1, (now() AT TIME ZONE '${TZ}')::date - 16, 2, 0)`, [oldMarkA]);
    await query(`INSERT INTO mark_feed_hourly (mark_id, hour, impressions, opens) VALUES ($1, ${localHour(16, 10)}, 3, 0)`, [oldMarkB]); // 16 days old, NOT rolled up
    await query(`INSERT INTO mark_feed_hourly (mark_id, hour, impressions, opens) VALUES ($1, date_trunc('hour', now()) - interval '1 day', 4, 0)`, [oldMarkB]); // recent

    await getJob("feed-cleanup")!.run(new Date());

    const a = await query("SELECT 1 FROM mark_feed_hourly WHERE mark_id = $1", [oldMarkA]);
    assert.equal(a.rowCount, 0, "very old and rolled-up rows are deleted");
    const b = await query<{ impressions: number }>("SELECT impressions FROM mark_feed_hourly WHERE mark_id = $1 ORDER BY impressions", [oldMarkB]);
    assert.deepEqual(b.rows.map((r) => r.impressions), [3, 4], "unrolled and recent rows are kept");
  });
});

describe("the one-at-a-time lock (database)", { skip: !RUN_DB }, () => {
  const NAME = "zt-test-job";
  let calls = 0;
  const job: JobDefinition = {
    name: NAME,
    title: "Test job",
    description: "Used by the tests",
    schedule: { kind: "interval", everyMinutes: 60 },
    run: async () => {
      calls += 1;
      return { calls };
    },
  };

  before(async () => {
    await query("DELETE FROM job_runs WHERE name = $1", [NAME]);
  });

  after(async () => {
    await query("DELETE FROM job_runs WHERE name = $1", [NAME]);
  });

  it("runs, records the run, and refuses a second copy while one is running", async () => {
    const first = await runJob(job, "manual");
    assert.equal(first.status, "ok");
    assert.equal(calls, 1);
    const recorded = await query<{ status: string }>("SELECT status FROM job_runs WHERE name = $1", [NAME]);
    assert.deepEqual(recorded.rows.map((r) => r.status), ["ok"]);

    await query("INSERT INTO job_runs (name, status) VALUES ($1, 'running')", [NAME]);
    const second = await runJob(job, "manual");
    assert.equal(second.status, "skipped");
    assert.equal(calls, 1, "the job did not run again");
  });

  it("treats a run that never finished (older than 30 minutes) as abandoned", async () => {
    await query("UPDATE job_runs SET started_at = now() - interval '31 minutes' WHERE name = $1 AND status = 'running'", [NAME]);
    const outcome = await runJob(job, "manual");
    assert.equal(outcome.status, "ok");
    const failed = await query("SELECT 1 FROM job_runs WHERE name = $1 AND status = 'failed' AND error LIKE 'abandoned%'", [NAME]);
    assert.equal(failed.rowCount, 1);
  });

  it("records a failure with its message", async () => {
    const broken: JobDefinition = { ...job, run: async () => Promise.reject(new Error("boom")) };
    const outcome = await runJob(broken, "manual");
    assert.equal(outcome.status, "failed");
    assert.equal(outcome.error, "boom");
  });
});

describe("weekly summary recipients and insights history (database)", { skip: !RUN_DB }, () => {
  const users: TestUser[] = [];
  let enabledVerified: TestUser;
  let enabledUnverified: TestUser;
  let disabledVerified: TestUser;
  let sentRecently: TestUser;
  let fan: TestUser;
  let historyMark = "";

  before(async () => {
    enabledVerified = await createUser("digestok");
    enabledUnverified = await createUser("digestun");
    disabledVerified = await createUser("digestoff");
    sentRecently = await createUser("digestrec");
    fan = await createUser("fan");
    users.push(enabledVerified, enabledUnverified, disabledVerified, sentRecently, fan);

    for (const user of [enabledVerified, disabledVerified, sentRecently]) await query("UPDATE users SET email_verified_at = now() WHERE id = $1", [user.id]);
    await query("INSERT INTO digest_subscriptions (user_id, enabled) VALUES ($1, TRUE)", [enabledVerified.id]);
    await query("INSERT INTO digest_subscriptions (user_id, enabled) VALUES ($1, TRUE)", [enabledUnverified.id]);
    await query("INSERT INTO digest_subscriptions (user_id, enabled) VALUES ($1, FALSE)", [disabledVerified.id]);
    await query("INSERT INTO digest_subscriptions (user_id, enabled, last_sent_at) VALUES ($1, TRUE, now() - interval '2 days')", [sentRecently.id]);

    const liked = await createMark(enabledVerified.id, { visibility: "public", title: "Digest mark" });
    await query("INSERT INTO mark_likes (mark_id, user_id) VALUES ($1, $2)", [liked, fan.id]);

    historyMark = await createMark(fan.id, { visibility: "public", title: "History mark" });
    await query(`INSERT INTO mark_feed_daily (mark_id, day, impressions, opens) VALUES ($1, (now() AT TIME ZONE '${TZ}')::date - 20, 40, 8)`, [historyMark]);
  });

  after(async () => {
    await cleanup(users);
  });

  it("selects only enabled, active, verified members who were not sent one this week", async () => {
    const ids = new Set((await selectDigestRecipients(1000)).map((r) => r.user_id));
    assert.ok(ids.has(enabledVerified.id));
    assert.ok(!ids.has(enabledUnverified.id), "unverified email");
    assert.ok(!ids.has(disabledVerified.id), "not opted in");
    assert.ok(!ids.has(sentRecently.id), "already sent this week");
  });

  it("composes an email with the numbers, and nothing for a quiet member", async () => {
    const email = await composeDigest(enabledVerified.id, "Owner");
    assert.ok(email);
    assert.match(email!.text, /1 like/);
    assert.match(email!.text, /unsubscribe\?token=/);
    assert.equal(await composeDigest(disabledVerified.id, "Quiet"), null);
  });

  it("shows daily totals from 20 days ago in a 30-day overview but not in a 14-day one", async () => {
    assert.equal((await buildOverview(fan.id, 30)).totals.views, 40);
    assert.equal((await buildOverview(fan.id, 30)).totals.opens, 8);
    assert.equal((await buildOverview(fan.id, 14)).totals.views, 0);
  });
});

// File: server/tests/db/jobs.test.ts
// End of file