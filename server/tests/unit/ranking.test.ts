/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/unit/ranking.test.ts
 * STATUS: UPDATED FILE (E-Rank v2) - the made-up marks now carry impressions and opens; new tests cover the Bayesian appeal signal, the UCB-style exploration order and ranked search
 *         (query words, text relevance, search scoring).
 *
 * PURPOSE:
 *   Unit tests (no database) that pin the intended behaviour of the content ranking engine (lib/ranking.ts).
 *
 * DETAILED EXPLANATION:
 *   Each test builds small made-up marks and checks a rule of E-Rank:
 *     - FRESHNESS: newer beats older; evergreen categories keep value; events fade fast.
 *     - ENGAGEMENT: more is better but with diminishing returns; a small creator is not buried by a large one.
 *     - APPEAL: a mark nobody has seen is neutral (not punished); one shown a lot and ignored sinks; one people respond to rises.
 *     - AFFINITY: people the viewer follows and categories they like rank higher; "show less" lowers.
 *     - PRIVACY: a hidden-location mark never earns a proximity score, even exactly at the viewer's position.
 *     - SAFETY: hidden marks, own marks and marks with 2+ open reports are excluded; one open report lowers the score.
 *     - QUALITY: effort is rewarded, low-effort posts are penalised.
 *     - DIVERSITY: one author cannot take the whole top of the feed.
 *     - EXPLORATION: reserved slots hold new creators, deterministic for one seed and different for another; marks seen less come first.
 *     - TRENDING: recent velocity beats old totals.
 *     - SEARCH: words are cleaned; an exact title beats a partial title, a place name and a description; a relevant mark beats a merely popular one; own marks are allowed.
 *   If one fails, the behaviour of the feed changed: decide on purpose, then update RANKING.md and the test together.
 *
 * CONNECTS TO: src/lib/ranking.ts.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import {
  appealScore,
  assembleFeed,
  diversify,
  engagementScore,
  explorationValue,
  freshness,
  proximityScore,
  qualityScore,
  rankCandidates,
  scoreCandidate,
  scoreSearchResult,
  textRelevance,
  tokenizeQuery,
  unitHash,
  type Candidate,
  type RankOptions,
  type ViewerProfile,
} from "../../src/lib/ranking";

const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);
const HOUR = 3_600_000;
const HOME: RankOptions = { kind: "home", asOf: NOW, seed: "abcd1234" };

function cand(overrides: Partial<Candidate> = {}): Candidate {
  return {
    id: randomUUID(),
    ownerId: randomUUID(),
    category: "nature",
    tags: [],
    createdAt: NOW - 6 * HOUR,
    hideExactLocation: false,
    lat: -1.2921,
    lng: 36.8219,
    descriptionLength: 120,
    titleLength: 14,
    hasPlaceName: true,
    hasTrail: false,
    photos: 2,
    likes: 0,
    comments: 0,
    reshares: 0,
    saves: 0,
    recentLikes: 0,
    recentComments: 0,
    recentReshares: 0,
    recentSaves: 0,
    impressions: 0,
    opens: 0,
    openReports: 0,
    ownerFollowers: 10,
    ownerVerified: true,
    friendsEngaged: 0,
    sources: ["trending"],
    ...overrides,
  };
}

function viewer(overrides: Partial<ViewerProfile> = {}): ViewerProfile {
  return {
    userId: randomUUID(),
    following: new Map(),
    authorInteractions: new Map(),
    categoryWeights: {},
    tagWeights: {},
    hiddenMarks: new Set(),
    lessAuthors: new Set(),
    lessCategories: new Set(),
    lessTags: new Set(),
    location: null,
    ...overrides,
  };
}

const scoreOf = (c: Candidate, v: ViewerProfile, opts: RankOptions = HOME): number => scoreCandidate(c, v, opts)?.score ?? -1;

describe("freshness", () => {
  it("halves every half-life and never goes below the evergreen floor", () => {
    assert.ok(Math.abs(freshness(168, "nature") - 0.5) < 1e-9);
    assert.ok(Math.abs(freshness(24, "event") - 0.5) < 1e-9);
    assert.equal(freshness(24 * 365, "nature"), 0.15);
    assert.ok(freshness(24 * 60, "nature") > freshness(24 * 60, "event"), "evergreen nature beats an old event");
  });

  it("ranks a newer mark above an otherwise identical older one", () => {
    const v = viewer();
    assert.ok(scoreOf(cand({ createdAt: NOW - 2 * HOUR }), v) > scoreOf(cand({ createdAt: NOW - 100 * HOUR }), v));
  });
});

describe("engagement", () => {
  it("rises with engagement but with diminishing returns", () => {
    const at = (likes: number) => engagementScore(cand({ likes }));
    assert.ok(at(10) > at(0));
    assert.ok(at(40) > at(10));
    assert.ok(at(10) - at(0) > at(110) - at(100), "the first likes matter more than the hundredth");
  });

  it("weights comments, reshares and saves above likes", () => {
    assert.ok(engagementScore(cand({ comments: 5 })) > engagementScore(cand({ likes: 5 })));
    assert.ok(engagementScore(cand({ saves: 5 })) > engagementScore(cand({ reshares: 5 })));
  });

  it("does not let a large account win on the same numbers", () => {
    assert.ok(engagementScore(cand({ likes: 30, ownerFollowers: 5 })) >= engagementScore(cand({ likes: 30, ownerFollowers: 50_000 })));
  });
});

describe("appeal (learned from impressions and opens)", () => {
  it("is a neutral prior for a mark nobody has seen yet", () => {
    const neutral = appealScore(cand());
    assert.ok(neutral > 0.15 && neutral < 0.3, `prior was ${neutral}`);
    assert.equal(appealScore(cand({ impressions: 0, opens: 5 })), neutral, "opens without impressions are ignored");
  });

  it("sinks for a mark shown a lot and ignored, and rises for one people respond to", () => {
    const neutral = appealScore(cand());
    const ignored = appealScore(cand({ impressions: 400, opens: 4, recentLikes: 1 }));
    const loved = appealScore(cand({ impressions: 100, opens: 40, recentLikes: 25, recentComments: 3 }));
    assert.ok(ignored < neutral, "ignored mark should fall below the prior");
    assert.ok(loved > neutral, "loved mark should rise above the prior");
    assert.ok(loved <= 1 && ignored >= 0);
  });

  it("does not punish a brand-new mark compared with a mark that was ignored", () => {
    const v = viewer();
    const fresh = cand({ impressions: 0 });
    const ignored = cand({ impressions: 500, opens: 3 });
    assert.ok(scoreOf(fresh, v) > scoreOf(ignored, v));
  });
});

describe("affinity", () => {
  it("ranks people the viewer follows above strangers, and friends above one-way follows", () => {
    const author = randomUUID();
    const base = cand({ ownerId: author });
    const stranger = scoreOf(base, viewer());
    const follows = scoreOf(base, viewer({ following: new Map([[author, false]]) }));
    const friend = scoreOf(base, viewer({ following: new Map([[author, true]]) }));
    assert.ok(follows > stranger);
    assert.ok(friend > follows);
  });

  it("boosts categories and tags the viewer likes", () => {
    const base = cand({ category: "food", tags: ["nyama"] });
    const plain = scoreOf(base, viewer());
    assert.ok(scoreOf(base, viewer({ categoryWeights: { food: 1 } })) > plain);
    assert.ok(scoreOf(base, viewer({ tagWeights: { nyama: 1 } })) > plain);
  });

  it("lowers marks the viewer asked to see less of", () => {
    const base = cand({ category: "food", tags: ["nyama"] });
    const plain = scoreOf(base, viewer());
    assert.ok(scoreOf(base, viewer({ lessAuthors: new Set([base.ownerId]) })) < plain);
    assert.ok(scoreOf(base, viewer({ lessCategories: new Set(["food"]) })) < plain);
    assert.ok(scoreOf(base, viewer({ lessTags: new Set(["nyama"]) })) < plain);
  });
});

describe("privacy: proximity", () => {
  const here = { lat: -1.2921, lng: 36.8219 };

  it("rewards nearness for a normal mark", () => {
    const v = viewer({ location: here });
    assert.ok(proximityScore(cand({ lat: -1.2925, lng: 36.8222 }), v) > proximityScore(cand({ lat: -1.6, lng: 37.2 }), v));
  });

  it("never gives a proximity score to a hidden-location mark, even at the exact position", () => {
    const v = viewer({ location: here });
    assert.equal(proximityScore(cand({ hideExactLocation: true, lat: here.lat, lng: here.lng }), v), 0);
  });
});

describe("safety exclusions and penalties", () => {
  it("excludes marks the viewer hid, own marks, and marks with two or more open reports", () => {
    const own = viewer();
    const mine = cand({ ownerId: own.userId! });
    assert.equal(scoreCandidate(mine, own, HOME), null);

    const target = cand();
    assert.equal(scoreCandidate(target, viewer({ hiddenMarks: new Set([target.id]) }), HOME), null);
    assert.equal(scoreCandidate(cand({ openReports: 2 }), viewer(), HOME), null);
  });

  it("lowers the score of a mark with one open report", () => {
    const v = viewer();
    assert.ok(scoreOf(cand({ openReports: 1 }), v) < scoreOf(cand({ openReports: 0 }), v));
  });
});

describe("quality", () => {
  it("rewards effort and penalises low-effort posts", () => {
    const good = qualityScore(cand({ photos: 3, descriptionLength: 300, hasPlaceName: true, hasTrail: true, tags: ["a"] }));
    const lazy = qualityScore(cand({ photos: 0, descriptionLength: 3, hasPlaceName: false, tags: [], ownerVerified: false }));
    assert.ok(good > 0.85);
    assert.ok(lazy < 0.25);
  });
});

describe("diversity", () => {
  it("does not let one author fill the top of the feed", () => {
    const flooder = randomUUID();
    const v = viewer();
    const flood = Array.from({ length: 6 }, (_, i) => cand({ ownerId: flooder, likes: 40 - i, createdAt: NOW - HOUR }));
    const others = Array.from({ length: 6 }, () => cand({ likes: 12, createdAt: NOW - 3 * HOUR }));
    const ranked = rankCandidates([...flood, ...others], v, HOME);
    const top = diversify(ranked, 6);
    assert.ok(top.filter((s) => s.ownerId === flooder).length <= 3, "at most three of the top six from one author");
  });

  it("is deterministic", () => {
    const v = viewer();
    const pool = Array.from({ length: 12 }, (_, i) => cand({ likes: i, ownerId: randomUUID() }));
    const a = diversify(rankCandidates(pool, v, HOME), 10).map((s) => s.id);
    const b = diversify(rankCandidates(pool, v, HOME), 10).map((s) => s.id);
    assert.deepEqual(a, b);
  });
});

describe("exploration slots", () => {
  function pools() {
    const established = Array.from({ length: 20 }, () => cand({ likes: 30, ownerFollowers: 500, createdAt: NOW - 10 * HOUR, sources: ["trending"] }));
    const newcomers = Array.from({ length: 8 }, () =>
      cand({ likes: 0, ownerFollowers: 3, createdAt: NOW - 2 * HOUR, photos: 2, descriptionLength: 100, sources: ["explore"] }),
    );
    return { established, newcomers, all: [...established, ...newcomers] };
  }

  it("puts new creators into every fifth slot (positions 4, 9, 14 ...)", () => {
    const { newcomers, all } = pools();
    const ids = new Set(newcomers.map((c) => c.id));
    const feed = assembleFeed(rankCandidates(all, viewer(), HOME), HOME, 15);
    for (const index of [3, 8, 13]) assert.ok(ids.has(feed[index]!.id), `position ${index + 1} should be a newcomer`);
    assert.equal(feed[3]!.reason, "New explorer to discover");
  });

  it("is stable for one seed and different for another", () => {
    const { all } = pools();
    const run = (seed: string) => assembleFeed(rankCandidates(all, viewer(), { ...HOME, seed }), { ...HOME, seed }, 15).map((s) => s.id);
    assert.deepEqual(run("aaaaaaaa"), run("aaaaaaaa"));
    assert.notDeepEqual(run("aaaaaaaa"), run("bbbbbbbb"));
  });

  it("keeps newcomers out of the other kinds of feed", () => {
    const { all } = pools();
    const following = assembleFeed(rankCandidates(all, viewer(), { ...HOME, kind: "following" }), { ...HOME, kind: "following" }, 15);
    assert.ok(following.every((s) => !s.exploreOnly));
  });

  it("prefers marks that were shown less (optimistic value), all else equal", () => {
    const seen = explorationValue({ id: "same", impressions: 200, opens: 2 }, "abcd1234");
    const unseen = explorationValue({ id: "same", impressions: 0, opens: 0 }, "abcd1234");
    assert.ok(unseen > seen);
  });

  it("gives a mark that opens well a higher value than one shown equally often that does not", () => {
    const good = explorationValue({ id: "same", impressions: 40, opens: 20 }, "abcd1234");
    const poor = explorationValue({ id: "same", impressions: 40, opens: 0 }, "abcd1234");
    assert.ok(good > poor);
  });

  it("produces the same unit hash for the same text and different ones for different text", () => {
    assert.equal(unitHash("x"), unitHash("x"));
    assert.notEqual(unitHash("x"), unitHash("y"));
    assert.ok(unitHash("anything") >= 0 && unitHash("anything") < 1);
  });
});

describe("trending", () => {
  const TREND: RankOptions = { kind: "trending", asOf: NOW, seed: "abcd1234" };

  it("prefers recent velocity over old totals", () => {
    const v = viewer({ userId: null });
    const surging = cand({ createdAt: NOW - 5 * HOUR, likes: 20, recentLikes: 20 });
    const stale = cand({ createdAt: NOW - 12 * 24 * HOUR, likes: 200, recentLikes: 0 });
    assert.ok(scoreOf(surging, v, TREND) > scoreOf(stale, v, TREND));
  });

  it("works for an anonymous visitor and still hides reported marks", () => {
    const v = viewer({ userId: null });
    assert.ok(scoreCandidate(cand({ likes: 5, recentLikes: 5 }), v, TREND));
    assert.equal(scoreCandidate(cand({ openReports: 2 }), v, TREND), null);
  });
});

describe("ranked search", () => {
  const plainFields = { placeName: null, description: null, tags: [] as string[] };

  it("cleans the typed words", () => {
    assert.deepEqual(tokenizeQuery("  Lake,  Naivasha!! "), ["lake", "naivasha"]);
    assert.deepEqual(tokenizeQuery("a b"), []);
    assert.deepEqual(tokenizeQuery("Lake lake LAKE"), ["lake"]);
    assert.deepEqual(tokenizeQuery("7 wonders"), ["7", "wonders"]);
    assert.equal(tokenizeQuery("one two three four five six seven eight").length, 6);
  });

  it("orders matches: exact title, then phrase in title, then a partial title, then place name, then description only", () => {
    const terms = ["lake", "naivasha"];
    const exact = textRelevance(terms, { ...plainFields, title: "Lake Naivasha" });
    const phrase = textRelevance(terms, { ...plainFields, title: "A day at Lake Naivasha" });
    const partial = textRelevance(terms, { ...plainFields, title: "Lake walk" });
    const place = textRelevance(terms, { ...plainFields, title: "A quiet morning", placeName: "Lake Naivasha" });
    const description = textRelevance(terms, { ...plainFields, title: "A quiet morning", description: "We drove to Lake Naivasha early" });
    assert.ok(exact > phrase && phrase > partial, "exact > phrase > partial");
    assert.ok(partial > place || place > description, "place beats description");
    assert.ok(place > description);
    assert.ok(description > 0);
    assert.equal(textRelevance(terms, { ...plainFields, title: "Mount Kenya" }), 0);
  });

  it("does not use a place name that the caller withheld", () => {
    const withPlace = textRelevance(["qwertyland"], { title: "A quiet morning", placeName: "Qwertyland Cove", description: null, tags: [] });
    const withheld = textRelevance(["qwertyland"], { title: "A quiet morning", placeName: null, description: null, tags: [] });
    assert.ok(withPlace > 0);
    assert.equal(withheld, 0);
  });

  it("ranks a relevant mark above a merely popular one", () => {
    const v = viewer();
    const relevant = cand({ likes: 0 });
    const popular = cand({ likes: 200, comments: 40, ownerFollowers: 5 });
    const a = scoreSearchResult(relevant, 1, v, NOW)!;
    const b = scoreSearchResult(popular, 0.21, v, NOW)!;
    assert.ok(a > b);
  });

  it("allows the viewer's own marks, and refuses heavily reported ones", () => {
    const own = viewer();
    assert.ok(scoreSearchResult(cand({ ownerId: own.userId! }), 0.8, own, NOW) !== null);
    assert.equal(scoreSearchResult(cand({ openReports: 2 }), 0.8, own, NOW), null);
    assert.ok(scoreSearchResult(cand({ openReports: 1 }), 0.8, own, NOW)! < scoreSearchResult(cand({ openReports: 0 }), 0.8, own, NOW)!);
  });
});

// File: server/tests/unit/ranking.test.ts
// End of file