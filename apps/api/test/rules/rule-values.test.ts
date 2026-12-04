import { describe, expect, it } from 'vitest';
import { getRuleDefinition } from '../../src/rules/registry';
import {
  assertScopeAllowed,
  localClock,
  normaliseTimeWindow,
  RuleValidationError,
  validateRuleValue,
  windowMatches,
} from '../../src/rules/rule-values';

describe('validateRuleValue', () => {
  const duration = getRuleDefinition('orders.quoteValidity');
  it('accepts values in range and rejects out of range or non-integers', () => {
    expect(validateRuleValue(duration, 900)).toBe(900);
    expect(() => validateRuleValue(duration, 5)).toThrow(RuleValidationError);
    expect(() => validateRuleValue(duration, 99999)).toThrow(RuleValidationError);
    expect(() => validateRuleValue(duration, 600.5)).toThrow(RuleValidationError);
    expect(() => validateRuleValue(duration, '600')).toThrow(RuleValidationError);
  });
  it('null clears an override', () => {
    expect(validateRuleValue(duration, null)).toBeNull();
  });
  it('validates enums (module states)', () => {
    const mod = getRuleDefinition('module.parcels');
    expect(validateRuleValue(mod, 'DRAIN')).toBe('DRAIN');
    expect(() => validateRuleValue(mod, 'MAYBE')).toThrow(RuleValidationError);
  });
  it('validates booleans', () => {
    expect(() => validateRuleValue(getRuleDefinition('flag.batching'), 'yes')).toThrow(RuleValidationError);
  });
  it('validates money as integer minor units within range', () => {
    const def = getRuleDefinition('money.riderCashLimit');
    expect(validateRuleValue(def, { amountMinor: '50000' })).toEqual({ amountMinor: '50000' });
    expect(validateRuleValue(def, { amountMinor: 25000 })).toEqual({ amountMinor: '25000' });
    expect(() => validateRuleValue(def, { amountMinor: '12.5' })).toThrow(RuleValidationError);
    expect(() => validateRuleValue(def, { amountMinor: '-1' })).toThrow(RuleValidationError);
    expect(() => validateRuleValue(def, { amountMinor: '99999999' })).toThrow(RuleValidationError);
  });
  it('requires both languages in maintenance notices', () => {
    const def = getRuleDefinition('app.customer.maintenanceNotice');
    expect(() => validateRuleValue(def, { messageFr: 'Maintenance', messageEn: '', expectedEndAt: null })).toThrow();
    expect(validateRuleValue(def, { messageFr: ' Maintenance ', messageEn: 'Maintenance', expectedEndAt: '2026-12-05T10:00:00Z' })).toEqual({
      messageFr: 'Maintenance',
      messageEn: 'Maintenance',
      expectedEndAt: '2026-12-05T10:00:00Z',
    });
  });
  it('enforces the locked OTP expiry floor through the range', () => {
    expect(() => validateRuleValue(getRuleDefinition('security.otp.expiry'), 3600)).toThrow(RuleValidationError);
  });
});

describe('scopes', () => {
  it('rejects scopes the rule does not allow', () => {
    expect(() => assertScopeAllowed(getRuleDefinition('money.cashRoundingStep'), 'CITY')).toThrow(RuleValidationError);
    expect(() => assertScopeAllowed(getRuleDefinition('money.cashRoundingStep'), 'COUNTRY')).not.toThrow();
  });
});

describe('time rules', () => {
  const def = getRuleDefinition('dispatch.offerTimeout');
  it('normalises windows into a canonical stream key', () => {
    expect(normaliseTimeWindow(def, { days: [5, 6, 5], start: '22:00', end: '02:00' })).toEqual({
      window: { days: [5, 6], start: '22:00', end: '02:00' },
      windowKey: '5,6@22:00-02:00',
    });
    expect(normaliseTimeWindow(def, null)).toEqual({ window: null, windowKey: '' });
  });
  it('rejects malformed windows and rules without time support', () => {
    expect(() => normaliseTimeWindow(def, { days: [0], start: '22:00', end: '02:00' })).toThrow();
    expect(() => normaliseTimeWindow(def, { days: [1], start: '25:00', end: '02:00' })).toThrow();
    expect(() => normaliseTimeWindow(getRuleDefinition('money.cashRoundingStep'), { days: [1], start: '10:00', end: '11:00' })).toThrow();
  });
  it('reads the local clock in Africa/Douala (UTC+1)', () => {
    // Friday 2026-12-04 21:30 UTC = 22:30 in Douala.
    expect(localClock(new Date('2026-12-04T21:30:00Z'), 'Africa/Douala')).toEqual({ weekday: 5, minutes: 22 * 60 + 30 });
  });
  it('matches same-day and overnight windows', () => {
    const lunch = { days: [1, 2, 3, 4, 5], start: '11:30', end: '14:00' };
    expect(windowMatches(lunch, new Date('2026-12-04T11:00:00Z'), 'Africa/Douala')).toBe(true); // Fri 12:00
    expect(windowMatches(lunch, new Date('2026-12-05T11:00:00Z'), 'Africa/Douala')).toBe(false); // Sat
    const night = { days: [5], start: '22:00', end: '02:00' };
    expect(windowMatches(night, new Date('2026-12-04T21:30:00Z'), 'Africa/Douala')).toBe(true); // Fri 22:30
    expect(windowMatches(night, new Date('2026-12-05T00:30:00Z'), 'Africa/Douala')).toBe(true); // Sat 01:30
    expect(windowMatches(night, new Date('2026-12-05T01:30:00Z'), 'Africa/Douala')).toBe(false); // Sat 02:30
    expect(windowMatches(night, new Date('2026-12-05T21:30:00Z'), 'Africa/Douala')).toBe(false); // Sat 22:30
  });
});
