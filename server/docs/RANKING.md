<!--
  PROJECT: E Marks the Spot
  FILE: server/docs/RANKING.md
  STATUS: NEW FILE

  PURPOSE:
    The design of E-Rank, the content ranking engine: what the feed shows first and why, with every formula, the reasons behind the choices, the privacy guarantees, how to tune it and
    how to measure whether it is working.

  DETAILED EXPLANATION:
    Read this before changing lib/ranking.ts or modules/feed/feed.ts. The numbers here are starting points based on well-known practice, NOT results measured on real users: they should be
    tuned with real data (see "Measuring and tuning").
-->

# E-Rank: how E Marks the Spot decides what you see

## Goals (in order)
1. **Safety and privacy first.** Never show what the viewer is not allowed to see, never reveal a hidden location, never expose who engaged with what.
2. **Relevance.** Put the marks this person is most likely to enjoy and act on first.
3. **Fairness.** New creators and small accounts must have a real chance; no single author or topic should flood the feed.
4. **Freshness with memory.** Events fade quickly; good travel content stays useful.
5. **Control and honesty.** The member can steer the feed, see what it learned and erase it. Reasons shown are short and never name people.

## The pipeline (one feed request)
1. **Profile of the viewer**: who they follow (and who follows back), whom they interact with, interests (categories and tags) learned from their own likes, comments, reshares, saves and marks (half-life 30 days), and their "show less" choices.
2. **Candidates (about 250)** from five sources, each already filtered by the normal mark privacy rule: *following* (30 days), *trending* (14 days, public), *nearby* (public, within 50 km, only when the viewer shared a rough location; hidden-location marks excluded), *interest* (top categories and tags, 60 days) and *explore* (fresh public marks with few likes).
3. **Signals** are loaded for all candidates in one query.
4. **Scoring** (lib/ranking.ts) and **diversity re-ranking** and **exploration slots**.
5. **Page**: the ordered ids are cut into a page and fetched again WITH the privacy rule, then returned with a short "why".

## Signals (all 0 to 1)
| Signal | Formula | Why |
| --- | --- | --- |
| freshness | `max(floor, 0.5^(age / halfLife))` | half-life: event 24 h, food and city 96 h, general 120 h, nature, adventure and culture 168 h. Floors: nature, adventure, culture 0.15; city and general 0.08; food 0.06; event 0 |
| engagement | `ln(1 + points) / ln(121)` times a small-creator factor | points = likes + 3 comments + 4 reshares + 5 saves. The logarithm gives diminishing returns, so the 100th like matters far less than the 5th. Factor `0.5 + 0.5 / (1 + 0.1 ln(1 + followers))` stops big accounts from winning automatically |
| velocity | `ln(1 + recent points) / ln(41)` | the same points, last 48 hours only. Engagers whose account is under a day old count half; comments count distinct people. Makes brigading by fresh fake accounts less effective |
| quality | base 0.4 + photos (up to 0.2) + description length (up to 0.15) + place name 0.05 + trail 0.05 + tags 0.05 + verified owner 0.05; minus 0.25 for no photo and almost no text; minus 0.1 for a tiny title; minus 0.25 per open report (max 0.5) | rewards effort, penalises low-effort and reported content |
| affinity | `1 - (1 - author)(1 - 0.6 category)(1 - 0.5 tag)` | "noisy OR": each reason adds, the result stays between 0 and 1. author: follow 0.5, friend 0.7, plus 0.07 per recent interaction up to 0.35 |
| proximity | `exp(-distance / 30 km)` | only when the viewer shared a location. **Hidden-location marks always get 0** |
| social | `min(1, friendsEngaged / 3)` | people the viewer follows engaged with it. Only the count is used |

## Scores
- **Home**: `relevance * (0.25 + 0.75 * freshness)` where relevance = weighted average of affinity 0.30, engagement 0.20, velocity 0.16, quality 0.12, proximity 0.12, social 0.10.
- **Following**: `(0.1 + 0.9 * freshness) * (0.5 + 0.5 * relevance)`: almost chronological, ranking only breaks near-ties.
- **Trending**: `(2 ln(1 + recentPoints) + ln(1 + totalPoints)) / (1 + ageHours / 36)^1.35 * (0.6 + 0.4 * quality)` (gravity formula). Works for visitors.
- **Penalties** (multiply): show less from the author x0.3, category x0.5, tag x0.6, an open report x0.5.
- **Hard exclusions**: marks the viewer hid; the viewer's own marks (home and following); marks with 2 or more open reports (waiting for a moderator).

## Keeping it varied and fair
- **Diversity**: picking one by one, a mark is multiplied by 0.55 for each earlier pick from the same author, 0.88 for each same-category pick among the last 4, and 0.5 if within 150 m of a recent pick (never applied to hidden-location marks).
- **Exploration**: in Home, positions 4, 9, 14... come from fresh marks (under 48 h, at most 6 engagement points, quality 0.45 or more, author under 200 followers, no reports), ordered by a seeded hash. About 20 percent of the first screens are discovery; each new scroll session gets a new seed.

## Paging and caching
The cursor holds `{offset, seed, asOf}`. Candidates are limited to marks created before `asOf` and freshness is measured at `asOf`, so scrolling gives a stable list without repeats. The ordered ids (max 200) are cached 5 minutes per viewer; the page itself is always re-fetched with the privacy rule.

## Privacy guarantees (enforced in code and tests)
1. Every candidate query contains `canViewMarkSql`; the page is fetched again with it.
2. Hidden-location marks never match "nearby" and never earn proximity.
3. Location is rounded to about 1 km, used within the request, never stored or logged.
4. "Friends engaged" is a count; "why" texts never contain names.
5. Learned interests are visible only to their owner and erasable (`DELETE /feed/interests`); erasing makes the engine ignore all earlier activity.
6. The admin explain route works only for marks the chosen viewer could see.

## Measuring and tuning (do this once real members exist)
Track, per feed request source and position: opens (click on a mark), likes, saves, "show less" presses, and the time to first interaction. Healthy signs: rising saves per 100 impressions, falling "show less" rate, a good share of opens from exploration slots (proves newcomers are not buried). Change ONE weight at a time, compare with an A/B split (half the members get the new weights) for at least a week. Keep the tests in `tests/unit/ranking.test.ts` green: they pin the intended behaviour (for example: a hidden-location mark never earns proximity).

## Known limits and next steps
- No impression tracking yet, so engagement is not a click-through RATE. With impressions, replace the engagement signal by a Bayesian (smoothed) rate.
- Cold start (new member): the feed relies on trending, nearby and exploration until they like or save a few marks. An optional "pick your interests" screen would speed this up.
- Text understanding (embeddings) is not used; tags and categories carry the interest signal.
- Depth is 200 items per session by design; deeper discovery is Explore and Search.

<!--
  File: server/docs/RANKING.md
  End of file
-->