import { describe, expect, it } from 'vitest';
import { isKnownPermission } from '../../src/auth/permissions';
import { LOCKED_PROTECTIONS, SECURITY_FLOORS } from '../../src/rules/locked-protections';
import {
  APP_MODULES,
  MODULES,
  RULE_GROUPS,
  RULES,
  getRuleDefinition,
  moduleById,
  moduleRuleKey,
  UnregisteredRuleError,
} from '../../src/rules/registry';
import { validateRuleValue } from '../../src/rules/rule-values';

describe('rule registry (§16.39)', () => {
  it('has unique keys', () => {
    const keys = RULES.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each(RULES.map((r) => [r.key, r] as const))('%s is well-formed and its default is valid', (_k, rule) => {
    expect(RULE_GROUPS).toContain(rule.group);
    expect(rule.scopes.length).toBeGreaterThan(0);
    expect(rule.label.fr.trim()).not.toBe('');
    expect(rule.label.en.trim()).not.toBe('');
    expect(rule.description.fr.trim()).not.toBe('');
    expect(rule.description.en.trim()).not.toBe('');
    expect(isKnownPermission(rule.permission)).toBe(true);
    expect(() => validateRuleValue(rule, rule.default)).not.toThrow();
    if ('min' in rule && 'max' in rule) expect(rule.min).toBeLessThanOrEqual(rule.max);
  });

  it('never allows money rules at PLATFORM level (currency must be known)', () => {
    for (const r of RULES.filter((x) => x.type === 'money')) expect(r.scopes).not.toContain('PLATFORM');
  });

  it('throws for unregistered keys', () => {
    expect(() => getRuleDefinition('orders.somethingMadeUp')).toThrow(UnregisteredRuleError);
  });
});

describe('locked protections', () => {
  it('have no admin control (no rule with the same name)', () => {
    const keys = RULES.map((r) => r.key.toLowerCase());
    for (const p of LOCKED_PROTECTIONS) expect(keys.some((k) => k.includes(p.toLowerCase()))).toBe(false);
  });

  it.each(Object.entries(SECURITY_FLOORS))('%s cannot be loosened past its floor', (key, floor) => {
    const def = getRuleDefinition(key);
    if (!('min' in def)) throw new Error(`${key} must be numeric`);
    if (floor.maxAllowed !== undefined) expect(def.max).toBeLessThanOrEqual(floor.maxAllowed);
    if (floor.minAllowed !== undefined) expect(def.min).toBeGreaterThanOrEqual(floor.minAllowed);
    expect(def.requiresSecondApproval).toBe(true);
  });
});

describe('module registry (§16.52)', () => {
  it('every module has a switch rule and known dependencies', () => {
    for (const m of MODULES) {
      expect(getRuleDefinition(moduleRuleKey(m.id)).type).toBe('enum');
      for (const d of [...m.dependsOn, ...(m.dependsOnAnyOf ?? []).flat()]) {
        expect(moduleById.has(d), `${m.id} depends on unknown ${d}`).toBe(true);
      }
    }
  });

  it('has no dependency cycles', () => {
    const visiting = new Set<string>();
    const done = new Set<string>();
    const visit = (id: string) => {
      if (done.has(id)) return;
      if (visiting.has(id)) throw new Error(`cycle at ${id}`);
      visiting.add(id);
      const m = moduleById.get(id)!;
      [...m.dependsOn, ...(m.dependsOnAnyOf ?? []).flat()].forEach(visit);
      visiting.delete(id);
      done.add(id);
    };
    expect(() => MODULES.forEach((m) => visit(m.id))).not.toThrow();
  });

  it('pilot defaults match CLAUDE.md §1A', () => {
    const on = (id: string) => moduleById.get(id)?.pilotDefault === 'ON';
    for (const id of ['restaurantDelivery', 'grocery', 'shops', 'pickup', 'parcels', 'payMtnMomo', 'payOrangeMoney', 'webOrdering']) {
      expect(on(id), id).toBe(true);
    }
    for (const id of ['hotels', 'healthAppointments', 'technicians', 'pharmacy', 'gas', 'dineIn', 'linkedTransport', 'whatsappOrdering', 'diasporaOrdering', 'errands', 'corporateAccounts', 'aiInsights', 'personalisation', 'appDriver', 'ridesMoto', 'ridesCarEco']) {
      expect(on(id), id).toBe(false);
    }
    expect(getRuleDefinition('flag.cashOnDelivery').default).toBe(false);
  });

  it('has a maintenance notice rule for every app', () => {
    for (const app of Object.keys(APP_MODULES)) expect(() => getRuleDefinition(`app.${app}.maintenanceNotice`)).not.toThrow();
  });
});
