/**
 * Quality-based dispatch (§16.18), as pure functions so the choice can be
 * tested and replayed from what each offer records.
 *
 * Step 1, eligible and close: candidates already passed every eligibility
 * filter (§9); only those within a "comparable" pickup time of the closest one
 * stay (closest + X seconds, or closest × (1 + Y %)).
 * Step 2, best quality first: a weighted score of rating, complaints, on-time
 * and acceptance/completion, each in basis points (0–10 000). Unknown parts
 * and new riders get the neutral middle score, so newcomers still get work.
 * Fairness: the same top rider is not chosen more than N times in a row while
 * a comparable rider is free.
 */

export const NEUTRAL = 5000; // not-a-rule: middle of the 0–10 000 basis-point scale
const FULL = 10_000; // not-a-rule: 100 % in basis points
const MAX_STARS = 5; // not-a-rule: rating scale
/** Complaints per 100 jobs at which the complaints part reaches zero. */
const COMPLAINTS_FLOOR_PER_100 = 10; // not-a-rule: scale of the complaints part (its weight is the rule)

export interface RiderStats {
  /** Delivered jobs, all time (new-partner threshold). */
  deliveredJobs: number;
  /** Recent offers answered (accepted, rejected or timed out) and accepted. */
  offersAnswered: number;
  offersAccepted: number;
  /** Recent jobs taken and how many ended delivered. */
  jobsTaken: number;
  jobsDelivered: number;
  /** Ratings and complaints arrive with the ratings and cases steps; null = unknown. */
  ratingAverage: number | null;
  complaintsPer100: number | null;
  onTimeRateBps: number | null;
}

export interface ScoringRules {
  comparableExtraSeconds: number;
  comparableExtraBps: number;
  weights: { rating: number; complaints: number; onTime: number; acceptance: number };
  newPartnerJobs: number;
  fairnessMaxConsecutive: number;
}

export interface CandidateInput {
  riderId: string;
  distanceMeters: number;
  etaSeconds: number;
  stats: RiderStats;
}

export interface ScoredCandidate {
  riderId: string;
  distanceMeters: number;
  etaSeconds: number;
  comparable: boolean;
  newPartner: boolean;
  score: number;
  parts: { rating: number; complaints: number; onTime: number; acceptance: number };
}

export type ChoiceReason = 'ONLY_CANDIDATE' | 'BEST_QUALITY' | 'FAIRNESS';

export interface Choice {
  winner: ScoredCandidate;
  reason: ChoiceReason;
  candidates: ScoredCandidate[];
}

const clamp = (v: number) => Math.max(0, Math.min(FULL, Math.round(v)));

export function qualityParts(s: RiderStats, newPartner: boolean): ScoredCandidate['parts'] {
  if (newPartner) return { rating: NEUTRAL, complaints: NEUTRAL, onTime: NEUTRAL, acceptance: NEUTRAL };
  const rating = s.ratingAverage === null ? NEUTRAL : clamp((s.ratingAverage / MAX_STARS) * FULL);
  const complaints = s.complaintsPer100 === null ? NEUTRAL : clamp(FULL - (s.complaintsPer100 / COMPLAINTS_FLOOR_PER_100) * FULL);
  const onTime = s.onTimeRateBps === null ? NEUTRAL : clamp(s.onTimeRateBps);
  const accept = s.offersAnswered > 0 ? (s.offersAccepted / s.offersAnswered) * FULL : NEUTRAL;
  const complete = s.jobsTaken > 0 ? (s.jobsDelivered / s.jobsTaken) * FULL : NEUTRAL;
  return { rating, complaints, onTime, acceptance: clamp((accept + complete) / 2) };
}

export function qualityScore(parts: ScoredCandidate['parts'], w: ScoringRules['weights']): number {
  const total = w.rating + w.complaints + w.onTime + w.acceptance;
  if (total <= 0) return NEUTRAL;
  return clamp((parts.rating * w.rating + parts.complaints * w.complaints + parts.onTime * w.onTime + parts.acceptance * w.acceptance) / total);
}

/** True when `eta` is within the comparable window of the closest candidate's `closest`. */
export function isComparable(eta: number, closest: number, rules: Pick<ScoringRules, 'comparableExtraSeconds' | 'comparableExtraBps'>): boolean {
  return eta <= closest + rules.comparableExtraSeconds || eta * FULL <= closest * (FULL + rules.comparableExtraBps);
}

/**
 * Picks the rider to offer the job to. `recentWinners` lists the riders of the
 * latest automatic offers in the city, newest first (for the fairness limit).
 * Returns null when there is no candidate.
 */
export function chooseRider(inputs: readonly CandidateInput[], rules: ScoringRules, recentWinners: readonly string[] = []): Choice | null {
  if (inputs.length === 0) return null;
  const closest = Math.min(...inputs.map((c) => c.etaSeconds));
  const candidates: ScoredCandidate[] = inputs.map((c) => {
    const newPartner = c.stats.deliveredJobs < rules.newPartnerJobs;
    const parts = qualityParts(c.stats, newPartner);
    return { riderId: c.riderId, distanceMeters: c.distanceMeters, etaSeconds: c.etaSeconds, comparable: isComparable(c.etaSeconds, closest, rules), newPartner, score: qualityScore(parts, rules.weights), parts };
  });
  const ranked = candidates
    .filter((c) => c.comparable)
    .sort((a, b) => b.score - a.score || a.etaSeconds - b.etaSeconds || a.riderId.localeCompare(b.riderId));
  const top = ranked[0] as ScoredCandidate;
  if (ranked.length === 1) return { winner: top, reason: 'ONLY_CANDIDATE', candidates };
  const n = rules.fairnessMaxConsecutive;
  if (n > 0 && recentWinners.length >= n && recentWinners.slice(0, n).every((r) => r === top.riderId)) {
    return { winner: ranked[1] as ScoredCandidate, reason: 'FAIRNESS', candidates };
  }
  return { winner: top, reason: 'BEST_QUALITY', candidates };
}

/** Estimated time to the pickup from a straight-line distance (detour factor and speed from the Rules center). */
export function etaSeconds(distanceMeters: number, detourFactorBps: number, speedKmh: number): number {
  const KMH_TO_MPS = 3.6; // not-a-rule: unit conversion
  if (speedKmh <= 0) return Number.MAX_SAFE_INTEGER;
  return Math.round(((distanceMeters * detourFactorBps) / FULL) / (speedKmh / KMH_TO_MPS));
}
