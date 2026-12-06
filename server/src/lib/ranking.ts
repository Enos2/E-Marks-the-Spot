/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/ranking.ts
 * STATUS: UPDATED FILE (E-Rank v2) - adds the Bayesian "appeal" signal (learned from impressions and opens), UCB-style ordering of the exploration slots, and the ranked-search
 *         functions (query words, text relevance, search score). Weights were rebalanced to make room for appeal.
 *
 * PURPOSE:
 *   E-Rank: the PURE scoring and ordering logic that decides which marks a member sees first. It contains no database and no network code, so it is fast, predictable and fully
 *   unit-tested (server/tests/unit/ranking.test.ts). The database side (finding candidates, loading signals) is in modules/feed/feed.ts.
 *
 * DETAILED EXPLANATION (the full design, with reasons and tuning advice, is in server/docs/RANKING.md):
 *   1. SIGNALS for each candidate mark, all between 0 and 1:
 *        fresh        2^(-age / half-life). Half-life by category: event 24 h, food and city 96 h, general 120 h, nature / adventure / culture 168 h. Evergreen floor so good travel
 *                     content never fully disappears (nature, adventure, culture 0.15).
 *        engagement   log-scaled weighted points (like 1, comment 3, reshare 4, save 5), so the 100th like matters far less than the 5th, mildly adjusted so small creators are not
 *                     buried by big accounts.
 *        velocity     the same points but only the LAST 48 HOURS. Engagers whose account is under a day old count half (anti-spam), distinct people only.
 *        appeal       NEW. How much people RESPOND when the mark is shown: a Bayesian-smoothed engagement rate and open rate over the last 48 hours. With no impressions it equals a
 *                     neutral prior (a brand-new mark is not punished); a mark shown many times and ignored sinks; one that people respond to rises. Prior strength: 30 impressions.
 *        quality      photos, a real description, a place name, a trail, tags, a verified owner; low-effort posts (no photo and almost no text) and reported marks lose points.
 *        affinity     noisy-OR of: author affinity (follow 0.5, friend 0.7, plus past interactions), category interest and tag interest (learned from behaviour and explicit picks).
 *        proximity    exp(-distance / 30 km) when the viewer shared a location. A mark with a HIDDEN LOCATION gets ZERO proximity (privacy: ranking must never reveal where it really is).
 *        social       how many people the viewer follows engaged with it (only the COUNT is used; names are never shown).
 *   2. SCORE. home: relevance (weighted blend of the signals) x (0.25 + 0.75 x fresh). following: almost chronological. trending: a gravity formula over recent engagement,
 *      softened by quality and appeal, available to anonymous visitors too. Then multiplicative "show less" penalties and a penalty for marks with an open report.
 *   3. HARD EXCLUSIONS: marks the viewer hid, the viewer's own marks (home and following), and marks with 2 or more OPEN reports (waiting for a moderator).
 *   4. DIVERSITY (greedy re-ranking): each next pick is penalised for repeating the same author (x0.55 per repeat), the same category among the last 4 picks (x0.88) and a place within
 *      150 m of a recent pick (x0.5, never for hidden-location marks, which would reveal their real position).
 *   5. EXPLORATION: in the home feed, every 5th slot (positions 4, 9, 14 ...) is filled from a pool of fresh marks (under 48 h) that have little engagement, from creators with
 *      few followers. The pool is ordered by an optimistic (UCB-style) value: marks that were shown LESS and open well come first, plus a small seeded random jitter. New creators get
 *      a fair chance, and the order is stable for one scroll session (same seed) but different next session.
 *   6. SEARCH: text relevance of the query words against title, place name, tags and description decides most of the order; quality, appeal, engagement, affinity and freshness break
 *      ties and lift good marks. A hidden-location mark's PLACE NAME is never used for anyone but its owner (the caller passes null).
 *   7. REASONS: an optional short, privacy-safe explanation ("From someone you follow", "Near you", "Trending now" ...).
 *   Everything is deterministic for the same inputs, asOf time and seed.
 *
 * USED BY: modules/feed/feed.ts, tests/unit/ranking.test.ts.
 *
 * AI NOTE: Keep this file free of database, network and environment imports. A change to a weight or formula must update RANKING.md and the tests. Never let a hidden-location mark
 *          earn a proximity score, never search a hidden-location place name for anyone but its owner, and never put names of people in a "reason".
 */

export type FeedKind = "home" | "following" | "trending";
export type SourceTag = "following" | "trending" | "nearby" | "interest" | "explore";

export interface Candidate {
  id: string;
  ownerId: string;
  category: string;
  tags: string[];
  /** Milliseconds since 1970. */
  createdAt: number;
  hideExactLocation: boolean;
  lat: number;
  lng: number;
  descriptionLength: number;
  titleLength: number;
  hasPlaceName: boolean;
  hasTrail: boolean;
  photos: number;
  /** All-time totals. */
  likes: number;
  comments: number;
  reshares: number;
  saves: number;
  /** Last 48 hours, already weighted (accounts younger than a day count half). */
  recentLikes: number;
  recentComments: number;
  recentReshares: number;
  recentSaves: number;
  /** Last 48 hours: how often the mark was shown in a feed and opened from it (anonymous counters). */
  impressions: number;
  opens: number;
  openReports: number;
  ownerFollowers: number;
  ownerVerified: boolean;
  /** How many people the viewer follows engaged with this mark. */
  friendsEngaged: number;
  sources: SourceTag[];
}

export interface ViewerProfile {
  userId: string | null;
  /** authorId -> true when the follow is mutual (friends). */
  following: Map<string, boolean>;
  /** authorId -> number of the viewer's likes, comments, reshares and saves on that author's marks recently. */
  authorInteractions: Map<string, number>;
  /** 0..1 */
  categoryWeights: Record<string, number>;
  /** 0..1 */
  tagWeights: Record<string, number>;
  hiddenMarks: Set<string>;
  lessAuthors: Set<string>;
  lessCategories: Set<string>;
  lessTags: Set<string>;
  location: { lat: number; lng: number } | null;
}

export interface RankOptions {
  kind: FeedKind;
  /** The moment the feed is anchored to (milliseconds). Freshness is measured against it. */
  asOf: number;
  /** Makes the exploration order stable inside one scroll session. */
  seed: string;
}

export interface ScoreParts {
  fresh: number;
  affinity: number;
  engagement: number;
  velocity: number;
  appeal: number;
  quality: number;
  proximity: number;
  social: number;
  trend: number;
}

export interface Scored {
  id: string;
  ownerId: string;
  category: string;
  lat: number;
  lng: number;
  hideExact: boolean;
  score: number;
  parts: ScoreParts;
  reason: string | null;
  exploreEligible: boolean;
  /** Reached the pool ONLY through the exploration source (it should appear only in exploration slots). */
  exploreOnly: boolean;
  impressions: number;
  opens: number;
}

/* ------------------------------------------------------------------ */
/* Constants (tune here, then update RANKING.md and the tests)          */
/* ------------------------------------------------------------------ */

export const HALF_LIFE_HOURS: Record<string, number> = { event: 24, food: 96, city: 96, general: 120, nature: 168, adventure: 168, culture: 168 };
export const EVERGREEN_FLOOR: Record<string, number> = { nature: 0.15, adventure: 0.15, culture: 0.15, city: 0.08, general: 0.08, food: 0.06, event: 0 };

type WeightSet = Record<"affinity" | "engagement" | "appeal" | "velocity" | "quality" | "proximity" | "social", number>;
export const WEIGHTS: Record<"home" | "following", WeightSet> = {
  home: { affinity: 0.28, engagement: 0.14, appeal: 0.12, velocity: 0.14, quality: 0.12, proximity: 0.1, social: 0.1 },
  following: { affinity: 0.25, engagement: 0.12, appeal: 0.08, velocity: 0.05, quality: 0.15, proximity: 0, social: 0.1 },
};

/** Search: text relevance decides most of the order. Weights sum to 1. */
export const SEARCH_WEIGHTS = { text: 0.52, quality: 0.12, engagement: 0.1, appeal: 0.08, affinity: 0.08, fresh: 0.1 };

export const PROXIMITY_SCALE_METERS = 30_000;
export const AUTHOR_REPEAT_PENALTY = 0.55;
export const CATEGORY_REPEAT_PENALTY = 0.88;
export const NEAR_DUPLICATE_METERS = 150;
export const EXPLORE_EVERY = 5;
export const EXPLORE_OFFSET = 3; // zero-based: positions 4, 9, 14 ...
export const MAX_OPEN_REPORTS = 2;

/** Bayesian prior for "appeal": as if every mark had already been shown 30 times with an average response. */
export const APPEAL_PRIOR_IMPRESSIONS = 30;
export const APPEAL_PRIOR_RATE = 0.04; // engagement points per impression
export const APPEAL_PRIOR_CTR = 0.1; // opens per impression
export const APPEAL_RATE_FULL = 0.2; // a rate of 0.20 points per impression counts as excellent
export const APPEAL_CTR_FULL = 0.4; // an open rate of 40 percent counts as excellent

const CATEGORY_NAMES: Record<string, string> = {
  nature: "nature",
  adventure: "adventure",
  food: "food",
  city: "city",
  culture: "culture",
  event: "event",
  general: "general",
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                        */
/* ------------------------------------------------------------------ */

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const toRad = (deg: number): number => (deg * Math.PI) / 180;

/** Distance in metres (haversine). Local copy so this file needs no environment. */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** A stable number in [0, 1) for any text (FNV-1a). Used for the seeded exploration order. */
export function unitHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0x1_0000_0000;
}

export function engagementPoints(likes: number, comments: number, reshares: number, saves: number): number {
  return likes + 3 * comments + 4 * reshares + 5 * saves;
}

/* ------------------------------------------------------------------ */
/* Signals                                                              */
/* ------------------------------------------------------------------ */

export function freshness(ageHours: number, category: string): number {
  const halfLife = HALF_LIFE_HOURS[category] ?? 120;
  const floor = EVERGREEN_FLOOR[category] ?? 0.05;
  return Math.max(floor, Math.pow(0.5, Math.max(0, ageHours) / halfLife));
}

export function engagementScore(c: Candidate): number {
  const points = engagementPoints(c.likes, c.comments, c.reshares, c.saves);
  const raw = clamp01(Math.log1p(points) / Math.log(1 + 120));
  const smallCreator = 1 / (1 + 0.1 * Math.log1p(c.ownerFollowers));
  return raw * (0.5 + 0.5 * smallCreator);
}

export function velocityScore(c: Candidate): number {
  const points = engagementPoints(c.recentLikes, c.recentComments, c.recentReshares, c.recentSaves);
  return clamp01(Math.log1p(points) / Math.log(1 + 40));
}

/**
 * How much people respond when the mark is SHOWN (Bayesian smoothing).
 *   rate = (recent engagement points + k * priorRate) / (impressions + k)       (k = 30)
 *   ctr  = (opens + k * priorCtr) / (impressions + k)
 * With no impressions both equal the prior, so a brand-new mark is neutral (about 0.22). Many impressions with little response push it toward 0; strong response toward 1.
 * KNOWN LIMIT: marks shown higher up get more opens (position bias); not corrected yet.
 */
export function appealScore(c: Candidate): number {
  const k = APPEAL_PRIOR_IMPRESSIONS;
  const impressions = Math.max(0, c.impressions);
  const opens = Math.min(Math.max(0, c.opens), impressions);
  const points = engagementPoints(c.recentLikes, c.recentComments, c.recentReshares, c.recentSaves);
  const rate = (points + k * APPEAL_PRIOR_RATE) / (impressions + k);
  const ctr = (opens + k * APPEAL_PRIOR_CTR) / (impressions + k);
  return clamp01(0.6 * (rate / APPEAL_RATE_FULL) + 0.4 * (ctr / APPEAL_CTR_FULL));
}

export function qualityScore(c: Candidate): number {
  let q = 0.4;
  q += 0.2 * Math.min(1, c.photos / 3);
  q += 0.15 * Math.min(1, c.descriptionLength / 200);
  if (c.hasPlaceName) q += 0.05;
  if (c.hasTrail) q += 0.05;
  if (c.tags.length > 0) q += 0.05;
  if (c.ownerVerified) q += 0.05;
  if (c.photos === 0 && c.descriptionLength < 15) q -= 0.25;
  if (c.titleLength < 3) q -= 0.1;
  q -= Math.min(0.5, 0.25 * c.openReports);
  return clamp01(q);
}

export function affinityScore(c: Candidate, viewer: ViewerProfile): number {
  const mutual = viewer.following.get(c.ownerId);
  let author = mutual === undefined ? 0 : mutual ? 0.7 : 0.5;
  const interactions = viewer.authorInteractions.get(c.ownerId) ?? 0;
  author = 1 - (1 - author) * (1 - Math.min(0.35, 0.07 * interactions));

  const category = clamp01(viewer.categoryWeights[c.category] ?? 0);
  const tagWeights = c.tags.map((tag) => viewer.tagWeights[tag] ?? 0).sort((a, b) => b - a);
  const tag = clamp01(((tagWeights[0] ?? 0) + (tagWeights[1] ?? 0)) / 2);

  return clamp01(1 - (1 - author) * (1 - 0.6 * category) * (1 - 0.5 * tag));
}

/** PRIVACY: a mark with a hidden location NEVER earns a proximity score, so ranking cannot reveal where it really is. */
export function proximityScore(c: Candidate, viewer: ViewerProfile): number {
  if (!viewer.location || c.hideExactLocation) return 0;
  return Math.exp(-distanceMeters(viewer.location, c) / PROXIMITY_SCALE_METERS);
}

export function socialScore(c: Candidate): number {
  return clamp01(c.friendsEngaged / 3);
}

/** Hacker-News-style gravity over recent engagement, softened by quality and appeal. Higher = more "trending". */
export function trendScore(c: Candidate, ageHours: number, quality: number, appeal: number): number {
  const recent = engagementPoints(c.recentLikes, c.recentComments, c.recentReshares, c.recentSaves);
  const total = engagementPoints(c.likes, c.comments, c.reshares, c.saves);
  const raw = 2 * Math.log1p(recent) + Math.log1p(total);
  return (raw / Math.pow(1 + Math.max(0, ageHours) / 36, 1.35)) * (0.6 + 0.4 * quality) * (0.8 + 0.4 * appeal);
}

/* ------------------------------------------------------------------ */
/* Eligibility, penalties, reasons                                      */
/* ------------------------------------------------------------------ */

export function isEligible(c: Candidate, viewer: ViewerProfile, opts: RankOptions): boolean {
  if (viewer.hiddenMarks.has(c.id)) return false;
  if (c.openReports >= MAX_OPEN_REPORTS) return false;
  if (opts.kind !== "trending" && viewer.userId !== null && c.ownerId === viewer.userId) return false;
  return true;
}

function penalty(c: Candidate, viewer: ViewerProfile): number {
  let multiplier = 1;
  if (viewer.lessAuthors.has(c.ownerId)) multiplier *= 0.3;
  if (viewer.lessCategories.has(c.category)) multiplier *= 0.5;
  if (c.tags.some((tag) => viewer.lessTags.has(tag))) multiplier *= 0.6;
  if (c.openReports >= 1) multiplier *= 0.5;
  return multiplier;
}

export function isExploreCandidate(c: Candidate, ageHours: number, quality: number): boolean {
  return (
    ageHours < 48 &&
    engagementPoints(c.likes, c.comments, c.reshares, c.saves) <= 6 &&
    quality >= 0.45 &&
    c.ownerFollowers < 200 &&
    c.openReports === 0
  );
}

/**
 * Optimistic (UCB-style) value of an exploration candidate: marks that were shown LESS and open well come first, with a small seeded random jitter.
 * (opens + 1) / (impressions + 4) is a smoothed open rate; 0.3 / sqrt(impressions + 1) is the "uncertainty bonus" that shrinks as the mark is seen more.
 */
export function explorationValue(s: { id: string; impressions: number; opens: number }, seed: string): number {
  return (s.opens + 1) / (s.impressions + 4) + 0.3 / Math.sqrt(s.impressions + 1) + 0.15 * unitHash(`${seed}:${s.id}`);
}

function pickReason(c: Candidate, viewer: ViewerProfile, parts: ScoreParts, kind: FeedKind): string | null {
  if (kind === "trending") return parts.velocity >= 0.35 ? "Trending now" : null;
  if (viewer.following.has(c.ownerId)) return "From someone you follow";
  if ((viewer.authorInteractions.get(c.ownerId) ?? 0) >= 3) return "You often like marks from this explorer";
  if (c.friendsEngaged >= 2) return "Popular with people you follow";
  const category = viewer.categoryWeights[c.category] ?? 0;
  if (category >= 0.6) return `Because you like ${CATEGORY_NAMES[c.category] ?? c.category} marks`;
  if (parts.proximity >= 0.5) return "Near you";
  if (parts.velocity >= 0.45) return "Trending now";
  return null;
}

/* ------------------------------------------------------------------ */
/* Scoring and ordering                                                 */
/* ------------------------------------------------------------------ */

export function scoreCandidate(c: Candidate, viewer: ViewerProfile, opts: RankOptions): Scored | null {
  if (!isEligible(c, viewer, opts)) return null;

  const ageHours = Math.max(0, (opts.asOf - c.createdAt) / 3_600_000);
  const quality = qualityScore(c);
  const appeal = appealScore(c);
  const parts: ScoreParts = {
    fresh: freshness(ageHours, c.category),
    affinity: affinityScore(c, viewer),
    engagement: engagementScore(c),
    velocity: velocityScore(c),
    appeal,
    quality,
    proximity: proximityScore(c, viewer),
    social: socialScore(c),
    trend: trendScore(c, ageHours, quality, appeal),
  };

  let score: number;
  if (opts.kind === "trending") {
    score = parts.trend;
  } else {
    const w = WEIGHTS[opts.kind];
    const weightSum = w.affinity + w.engagement + w.appeal + w.velocity + w.quality + w.proximity + w.social;
    const relevance =
      (w.affinity * parts.affinity +
        w.engagement * parts.engagement +
        w.appeal * parts.appeal +
        w.velocity * parts.velocity +
        w.quality * parts.quality +
        w.proximity * parts.proximity +
        w.social * parts.social) /
      weightSum;
    score = opts.kind === "following" ? (0.1 + 0.9 * parts.fresh) * (0.5 + 0.5 * relevance) : (0.25 + 0.75 * parts.fresh) * relevance;
  }
  score *= penalty(c, viewer);

  return {
    id: c.id,
    ownerId: c.ownerId,
    category: c.category,
    lat: c.lat,
    lng: c.lng,
    hideExact: c.hideExactLocation,
    score,
    parts,
    reason: pickReason(c, viewer, parts, opts.kind),
    exploreEligible: opts.kind === "home" && isExploreCandidate(c, ageHours, quality),
    exploreOnly: c.sources.length > 0 && c.sources.every((source) => source === "explore"),
    impressions: c.impressions,
    opens: c.opens,
  };
}

export function rankCandidates(candidates: Candidate[], viewer: ViewerProfile, opts: RankOptions): Scored[] {
  const scored: Scored[] = [];
  for (const candidate of candidates) {
    const result = scoreCandidate(candidate, viewer, opts);
    if (result) scored.push(result);
  }
  return scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

/** Greedy re-ranking: repeated authors, categories and places are penalised so the feed stays varied. Deterministic. */
export function diversify(scored: Scored[], limit: number): Scored[] {
  const remaining = [...scored].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const selected: Scored[] = [];
  const authorCount = new Map<string, number>();

  while (selected.length < limit && remaining.length > 0) {
    const recentCategories = selected.slice(-4).map((s) => s.category);
    const recentPlaces = selected.slice(-10).filter((s) => !s.hideExact);
    let bestIndex = 0;
    let bestValue = -Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i]!;
      let value = candidate.score * Math.pow(AUTHOR_REPEAT_PENALTY, authorCount.get(candidate.ownerId) ?? 0);
      value *= Math.pow(CATEGORY_REPEAT_PENALTY, recentCategories.filter((category) => category === candidate.category).length);
      if (!candidate.hideExact && recentPlaces.some((place) => distanceMeters(place, candidate) < NEAR_DUPLICATE_METERS)) value *= 0.5;
      if (value > bestValue + 1e-12) {
        bestValue = value;
        bestIndex = i;
      }
    }

    const [picked] = remaining.splice(bestIndex, 1);
    if (!picked) break;
    selected.push(picked);
    authorCount.set(picked.ownerId, (authorCount.get(picked.ownerId) ?? 0) + 1);
  }
  return selected;
}

/**
 * Turns the scored candidates into the final ordered list.
 * home: diversified ranking with exploration slots; following and trending: diversified ranking only.
 */
export function assembleFeed(scored: Scored[], opts: RankOptions, depth: number): Scored[] {
  const main = diversify(
    scored.filter((s) => !s.exploreOnly),
    depth,
  );
  if (opts.kind !== "home") return main;

  const pool = scored
    .filter((s) => s.exploreEligible)
    .sort((a, b) => explorationValue(b, opts.seed) - explorationValue(a, opts.seed) || a.id.localeCompare(b.id));

  const used = new Set<string>();
  const output: Scored[] = [];
  let mainIndex = 0;
  let poolIndex = 0;

  while (output.length < depth) {
    const wantsExplore = output.length % EXPLORE_EVERY === EXPLORE_OFFSET;
    let next: Scored | undefined;

    if (wantsExplore) {
      while (poolIndex < pool.length && used.has(pool[poolIndex]!.id)) poolIndex++;
      const fromPool = pool[poolIndex];
      if (fromPool) {
        poolIndex++;
        next = { ...fromPool, reason: "New explorer to discover" };
      }
    }
    if (!next) {
      while (mainIndex < main.length && used.has(main[mainIndex]!.id)) mainIndex++;
      next = main[mainIndex];
      if (next) mainIndex++;
    }
    if (!next) {
      // Main list is used up: top up from what is left of the exploration pool.
      while (poolIndex < pool.length && used.has(pool[poolIndex]!.id)) poolIndex++;
      const rest = pool[poolIndex];
      if (!rest) break;
      poolIndex++;
      next = { ...rest, reason: "New explorer to discover" };
    }
    used.add(next.id);
    output.push(next);
  }
  return output;
}

/* ------------------------------------------------------------------ */
/* Ranked search                                                        */
/* ------------------------------------------------------------------ */

export interface SearchFields {
  title: string;
  /** Pass null when the viewer must not use the place name (a hidden-location mark of someone else). */
  placeName: string | null;
  description: string | null;
  tags: string[];
}

/** Splits what the member typed into at most 6 lower-case words of 2+ letters (or any number). */
export function tokenizeQuery(raw: string): string[] {
  const words = raw
    .toLowerCase()
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 2 || /^\p{N}+$/u.test(word));
  return [...new Set(words)].slice(0, 6);
}

/**
 * How well the words match one mark, 0..1: an exact title is 1, the whole phrase inside the title 0.9, words in the title up to 0.7, words in the place name up to 0.55,
 * exact tags up to 0.5, and the description adds a little. A word that starts a title word earns a small bonus.
 */
export function textRelevance(terms: string[], fields: SearchFields): number {
  if (terms.length === 0) return 0;
  const title = fields.title.toLowerCase();
  const place = (fields.placeName ?? "").toLowerCase();
  const description = (fields.description ?? "").toLowerCase();
  const tags = fields.tags.map((tag) => tag.toLowerCase());
  const fraction = (text: string): number => terms.filter((term) => text.includes(term)).length / terms.length;

  const phrase = terms.join(" ");
  let titleScore = 0;
  if (title === phrase) titleScore = 1;
  else if (title.includes(phrase)) titleScore = 0.9;
  else titleScore = 0.7 * fraction(title);
  if (titleScore > 0) {
    const titleWords = title.split(/[^\p{L}\p{N}]+/u);
    if (terms.some((term) => titleWords.some((word) => word.startsWith(term)))) titleScore += 0.05;
  }
  const placeScore = 0.55 * fraction(place);
  const tagScore = 0.5 * (terms.filter((term) => tags.includes(term)).length / terms.length);
  const primary = Math.min(1, Math.max(titleScore, placeScore, tagScore));
  const descriptionScore = 0.35 * fraction(description);
  return clamp01(primary + (1 - primary) * descriptionScore * 0.6);
}

/** Score of one search result, or null when it must not be shown (2+ open reports). Own marks ARE allowed in search. */
export function scoreSearchResult(c: Candidate, text: number, viewer: ViewerProfile, asOf: number): number | null {
  if (c.openReports >= MAX_OPEN_REPORTS) return null;
  const ageHours = Math.max(0, (asOf - c.createdAt) / 3_600_000);
  const w = SEARCH_WEIGHTS;
  const score =
    w.text * text +
    w.quality * qualityScore(c) +
    w.engagement * engagementScore(c) +
    w.appeal * appealScore(c) +
    w.affinity * affinityScore(c, viewer) +
    w.fresh * freshness(ageHours, c.category);
  return score * (c.openReports >= 1 ? 0.5 : 1);
}

// File: server/src/lib/ranking.ts
// End of file