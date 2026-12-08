import { describe, expect, it } from 'vitest';
import { chooseRider, etaSeconds, isComparable, NEUTRAL, qualityParts, type CandidateInput, type RiderStats, type ScoringRules } from '../../src/delivery/dispatch-scoring';

const rules: ScoringRules = { comparableExtraSeconds: 180, comparableExtraBps: 2500, weights: { rating: 4000, complaints: 3000, onTime: 1500, acceptance: 1500 }, newPartnerJobs: 20, fairnessMaxConsecutive: 3 };
const veteran = (over: Partial<RiderStats> = {}): RiderStats => ({ deliveredJobs: 100, offersAnswered: 50, offersAccepted: 45, jobsTaken: 45, jobsDelivered: 44, ratingAverage: 4.5, complaintsPer100: 1, onTimeRateBps: 9000, ...over });
const c = (riderId: string, etaSeconds: number, stats: RiderStats = veteran()): CandidateInput => ({ riderId, distanceMeters: etaSeconds * 5, etaSeconds, stats });

describe('quality-based dispatch (§16.18)', () => {
  it('keeps only riders comparable to the closest: closest + X seconds or closest × (1 + Y %)', () => {
    expect(isComparable(400, 300, rules)).toBe(true); // +100 s
    expect(isComparable(480, 300, rules)).toBe(true); // +180 s exactly
    expect(isComparable(490, 300, rules)).toBe(false);
    expect(isComparable(1240, 1000, rules)).toBe(true); // +24 %
    expect(isComparable(1260, 1000, rules)).toBe(false); // +26 % and +260 s
  });

  it('prefers the better rider among comparable ones, never a far better one', () => {
    const poor = veteran({ ratingAverage: 3.2, complaintsPer100: 6 });
    const great = veteran({ ratingAverage: 4.9, complaintsPer100: 0 });
    const choice = chooseRider([c('closest-poor', 300, poor), c('near-great', 420, great), c('far-perfect', 2000, veteran({ ratingAverage: 5, complaintsPer100: 0, onTimeRateBps: 10_000 }))], rules);
    expect(choice?.winner.riderId).toBe('near-great');
    expect(choice?.reason).toBe('BEST_QUALITY');
    expect(choice?.candidates.find((x) => x.riderId === 'far-perfect')?.comparable).toBe(false);
  });

  it('gives new riders a neutral score so they still receive work', () => {
    const parts = qualityParts(veteran({ deliveredJobs: 3, ratingAverage: 1 }), true);
    expect(parts).toEqual({ rating: NEUTRAL, complaints: NEUTRAL, onTime: NEUTRAL, acceptance: NEUTRAL });
    const choice = chooseRider([c('newcomer', 300, veteran({ deliveredJobs: 2 })), c('weak-veteran', 310, veteran({ ratingAverage: 2, complaintsPer100: 8, onTimeRateBps: 4000 }))], rules);
    expect(choice?.winner.riderId).toBe('newcomer');
  });

  it('unknown ratings and complaints count as neutral; acceptance and completion come from offers and jobs', () => {
    const p = qualityParts(veteran({ ratingAverage: null, complaintsPer100: null, onTimeRateBps: null, offersAnswered: 10, offersAccepted: 5, jobsTaken: 5, jobsDelivered: 5 }), false);
    expect(p).toEqual({ rating: NEUTRAL, complaints: NEUTRAL, onTime: NEUTRAL, acceptance: 7500 });
  });

  it('fairness: the same top rider is not chosen more than N times in a row when another is free', () => {
    const top = veteran({ ratingAverage: 5 });
    const ok = veteran({ ratingAverage: 4 });
    expect(chooseRider([c('top', 300, top), c('other', 320, ok)], rules, ['top', 'top'])?.winner.riderId).toBe('top');
    const fair = chooseRider([c('top', 300, top), c('other', 320, ok)], rules, ['top', 'top', 'top']);
    expect(fair).toMatchObject({ winner: { riderId: 'other' }, reason: 'FAIRNESS' });
    // Alone, the top rider still gets the job.
    expect(chooseRider([c('top', 300, top)], rules, ['top', 'top', 'top'])?.reason).toBe('ONLY_CANDIDATE');
    expect(chooseRider([], rules)).toBeNull();
  });

  it('estimates the time to pickup from the straight line, detour factor and speed', () => {
    expect(etaSeconds(1000, 13_000, 18)).toBe(260); // 1.3 km at 5 m/s
  });
});
