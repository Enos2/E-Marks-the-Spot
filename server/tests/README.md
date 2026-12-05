<!--
  PROJECT: E Marks the Spot
  FILE: server/tests/README.md
  STATUS: NEW FILE

  PURPOSE:
    How to run the server's automated tests and what they protect.

  DETAILED EXPLANATION:
    The tests use Node's built-in test runner (node:test) started through tsx, so NO new npm package is needed. They read server/.env like the server does, so run them from the
    server folder. Unit tests run anywhere. The database tests are opt-in because they write (temporary) rows.
-->

# Server tests

Run from the `server` folder:

```powershell
npx tsx tests/run-all.ts
```

This runs the **unit tests** (no database needed). Database tests are skipped and reported as "skipped".

## Database tests (privacy checks against a real database)

They create a few temporary members named `zt_<label>_<random>` with marks, follows, blocks and collections, check who can see what, and delete everything again (deleting a member removes their data by cascade).
**Use a Neon branch, not your main data**: in the Neon console create a branch, apply the migrations to it, and use its connection string just for this terminal window:

```powershell
$env:DATABASE_URL = "paste the branch connection string here"
$env:TEST_DB = "yes"
npx tsx tests/run-all.ts
Remove-Item Env:TEST_DB
Remove-Item Env:DATABASE_URL
```

(A value set in the terminal wins over the one in `.env`.) All migrations (001 to 006) must be applied to that database first.

## What is checked

| File | What it protects |
| --- | --- |
| `unit/security.test.ts` | password policy and hashing, access tokens (forged / wrong key / "alg none" are refused), field encryption, text cleaning, two-factor codes (RFC 6238 test values, no code reuse) and backup codes |
| `unit/geo-and-pagination.test.ts` | distance and trail maths, location fuzzing (fixed offset 150-400 m), page cursors |
| `unit/mark-privacy.test.ts` | what a stranger sees of a mark with "hide exact location" (fuzzed point, no place name, no trail) versus its owner |
| `db/visibility.test.ts` | the rule "who may see a mark" for owner, friend, follower, stranger, blocked people, anonymous visitors, deleted, moderated and suspended-owner cases; the hidden-location search rule |
| `db/collections.test.ts` | the rule "who may see a collection", moderation, and that private marks never show inside a public collection |
| `db/api-privacy.test.ts` | over real HTTP: private marks and collections answer 404, a hidden location stays fuzzed and stable |

## Rules for changing the tests
1. A change to visibility, blocking, location privacy or moderation must keep these tests passing. Add a test for every new privacy rule.
2. Never weaken an assertion to make a test pass without understanding why it failed.
3. Test data must always use the `zt_` prefix and be removed in an `after` hook.

<!--
  File: server/tests/README.md
  End of file
-->