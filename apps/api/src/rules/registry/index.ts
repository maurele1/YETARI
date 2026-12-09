import { RULES } from './rules';
import type { RuleDefinition } from './types';

export * from './types';
export * from './modules';
export { EQUIPMENT, RULES, VEHICLE_TYPES, type Equipment, type VehicleType } from './rules';

const byKey = new Map<string, RuleDefinition>();
for (const rule of RULES) {
  if (byKey.has(rule.key)) throw new Error(`Duplicate rule key in registry: ${rule.key}`);
  byKey.set(rule.key, rule);
}

export class UnregisteredRuleError extends Error {
  constructor(key: string) {
    super(`Rule "${key}" is not in the registry (§16.39). Declare it in src/rules/registry/rules.ts.`);
    this.name = 'UnregisteredRuleError';
  }
}

export function getRuleDefinition(key: string): RuleDefinition {
  const def = byKey.get(key);
  if (!def) throw new UnregisteredRuleError(key);
  return def;
}

export function isRegisteredRule(key: string): boolean {
  return byKey.has(key);
}
