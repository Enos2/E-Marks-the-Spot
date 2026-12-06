<!--
  PROJECT: E Marks the Spot
  FILE: server/docs/RANKING.md
  STATUS: UPDATED FILE (E-Rank v2) - adds the appeal signal (impressions and opens), the exploration bandit, the interest picker and ranked search; weights rebalanced.

  PURPOSE:
    The design of E-Rank, the content ranking engine: what the feed shows first and why, with every formula, the reasons behind the choices, the privacy guarantees, how to tune it and
    how to measure whether it is working.

  DETAILED EXPLANATION:
    Read this before changing lib/ranking.ts or modules/feed/feed.ts. The numbers here are starting points based on well-known practice, NOT results measured on real users: they should be
    tuned with real data (see "Measuring and tuning").
-->

# E-Rank: how E Marks the Spot decides what you see

## Goals (in order)
1. **Safety and privacy first.** Never show what the viewer is not allowed to see, never reveal a hidden location, never expose who engaged with what or who saw what.
2. **Relevance.** Put the marks this person is most likely to enjoy and act on first.
3. **Fairness.** New creators and small accounts must have a real chance; no single author or topic should flood the feed.
4. **Freshness with memory.** Events fade quickly; good travel content stays useful.
5. **Control and honesty.** The member can steer the feed, pick interests, see what it learned and erase it. Reasons shown are short and never name people.

## The pipeline (one feed request)
1. **Profile of the viewer**: who they follow (and who follows back), whom they interact with, interests (learned from their own likes, comments, reshares, saves and marks, half-life 30 days, PLUS explicit picks from "What do you enjoy?"), and their "show less" choices.
2. **Candidates (about 250)** from five sources, each already filtered by the normal mark privacy rule: *following* (30 days), *trending* (14 days, public), *nearby* (public, within 50 km, only when the viewer shared a rough location; hidden-location marks excluded), *interest* (top categories and tags, 60 days) and *explore* (fresh public marks with few likes).
3. **Signals** are loaded for all candidates in one query.
4. **Scoring** (lib/ranking.ts), **diversity re-ranking** and **exploration slots**.
5. **Page**: the ordered ids are cut into a page and fetched again WITH the privacy rule, then returned with a short "why".

## Signals (all 0 to 1)
| Signal | Formula | Why |
| --- | --- | --- |
| freshness | `max(floor, 0.5^(age / halfLife))` | half-life: event 24 h, food and city 96 h, general 120 h, nature, adventure and culture 168 h. Floors: nature, adventure, culture 0.15; city and general 0.08; food 0.06; event 0 |
| engagement | `ln(1 + points) / ln(121)` times a small-creator factor | points = likes + 3 comments + 4 reshares + 5 saves. The logarithm gives diminishing returns. Factor `0.5 + 0.5 / (1 + 0.1 ln(1 + followers))` stops big accounts from winning automatically |
| velocity | `ln(1 + recent points) / ln(41)` | the same points, last 48 hours only. Engagers whose account is under a day old count half; comments count distinct people |
| **appeal** (new) | `0.6 * rate/0.20 + 0.4 * ctr/0.40`, clamped to 0..1, where `rate = (points48 + 30*0.04) / (impressions48 + 30)` and `ctr = (opens48 + 30*0.10) / (impressions48 + 30)` | **Bayesian smoothing**: it is as if every mark had already been shown 30 times with an average response. With no impressions it equals the neutral prior (about 0.22), so brand-new marks are not punished. Shown a lot and ignored: sinks toward 0. Strong response: rises toward 1 |
| quality | base 0.4 + photos (up to 0.2) + description length (up to 0.15) + place name 0.05 + trail 0.05 + tags 0.05 + verified owner 0.05; minus 0.25 for no photo and almost no text; minus 0.1 for a tiny title; minus 0.25 per open report (max 0.5) | rewards effort, penalises low-effort and reported content |
| affinity | `1 - (1 - author)(1 - 0.6 category)(1 - 0.5 tag)` | "noisy OR". author: follow 0.5, friend 0.7, plus 0.07 per recent interaction up to 0.35. Explicit picks count at least 0.7 (category) and 0.6 (tag) |
| proximity | `exp(-distance / 30 km)` | only when the viewer shared a location. **Hidden-location marks always get 0** |
| social | `min(1, friendsEngaged / 3)` | people the viewer follows engaged with it. Only the count is used |

## Scores
- **Home**: `relevance * (0.25 + 0.75 * freshness)`, relevance = weighted average with affinity 0.28, engagement 0.14, appeal 0.12, velocity 0.14, quality 0.12, proximity 0.10, social 0.10.
- **Following**: `(0.1 + 0.9 * freshness) * (0.5 + 0.5 * relevance)`: almost chronological.
- **Trending**: `(2 ln(1 + recentPoints) + ln(1 + totalPoints)) / (1 + ageHours / 36)^1.35 * (0.6 + 0.4 * quality) * (0.8 + 0.4 * appeal)`. Works for visitors.
- **Search**: `0.52 text + 0.12 quality + 0.10 engagement + 0.08 appeal + 0.08 affinity + 0.10 freshness`. Text relevance: exact title 1, phrase in title 0.9, words in title up to 0.7 (+0.05 for a word start), place name up to 0.55, exact tags up to 0.5, description adds a little. Own marks are allowed; marks with 2+ open reports are not.
- **Penalties** (multiply): show less from the author x0.3, category x0.5, tag x0.6, an open report x0.5.
- **Hard exclusions** (feeds): marks the viewer hid; the viewer's own marks (home and following); marks with 2 or more open reports.

## Keeping it varied, fair and learning
- **Diversity**: a mark is multiplied by 0.55 for each earlier pick from the same author, 0.88 for each same-category pick among the last 4, and 0.5 if within 150 m of a recent pick (never for hidden-location marks).
- **Exploration** (every 5th slot in Home: positions 4, 9, 14...): fresh marks (under 48 h, at most 6 engagement points, quality 0.45+, author under 200 followers, no reports). The pool is ordered by an **optimistic UCB-style value** `(opens + 1) / (impressions + 4) + 0.3 / sqrt(impressions + 1) + 0.15 * seededRandom`: marks that were shown less and that open well come first, so the system learns about new content quickly and stops wasting slots on content that does not work. The random part is stable for one scroll session.
- **Interest picker**: a new member is asked "What do you enjoy?" once (categories and a few tags); the answer weighs like a learned interest and can be edited in Settings -> My feed. "Forget what the feed learned" erases only the LEARNED part.

## Impression counters (how the engine learns without watching people)
The apps report which marks were shown (visible at least half for one second) and opened. The server adds to `mark_feed_hourly`: per mark, per hour, TWO numbers. **No user id is stored**, so nobody can reconstruct who saw what. Own marks, marks the viewer may not see and unknown ids are ignored. Rows older than 14 days are deleted. KNOWN LIMIT: marks shown higher get more opens (position bias); not corrected yet.

## Paging and caching
The cursor holds `{offset, seed, asOf}`. Candidates are limited to marks created before `asOf` and freshness is measured at `asOf`, so scrolling gives a stable list without repeats. The ordered ids (max 200) are cached 5 minutes per viewer; the page itself is always re-fetched with the privacy rule.

## Privacy guarantees (enforced in code and tests)
1. Every candidate query contains `canViewMarkSql`; the page is fetched again with it.
2. Hidden-location marks never match "nearby" and never earn proximity.
3. **The place name of a hidden-location mark is never matched or scored in search for anyone but its owner** (otherwise a search could reveal where the mark is).
4. Location is rounded to about 1 km, used within the request, never stored or logged.
5. "Friends engaged" is a count; "why" texts never contain names.
6. Impression counters hold no user id.
7. Learned interests are visible only to their owner and erasable (`DELETE /feed/interests` sets `reset_at`).
8. The admin explain route works only for marks the chosen viewer could see.

## Measuring and tuning (do this once real members exist)
Track per source and position: opens, likes, saves, "show less" presses, time to first interaction. Healthy signs: rising saves per 100 impressions, falling "show less" rate, a good share of opens from exploration slots. Change ONE weight at a time, compare with an A/B split (half the members get the new weights) for at least a week. Keep the tests in `tests/unit/ranking.test.ts` green: they pin the intended behaviour.

## Known limits and next steps
- Position bias in the appeal signal (inverse-propensity weighting is the fix once there is enough data).
- Search uses word matching (ILIKE with trigram indexes), not typo tolerance or meaning. Next: typo tolerance (trigram similarity) and, later, embeddings.
- Depth is 200 items per session by design; deeper discovery is Explore and Search.
- The older `/recommendations` routes still serve people suggestions.

<!--
  File: server/docs/RANKING.md
  End of file
-->