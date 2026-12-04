export type ScopeLevel =
  | 'PLATFORM'
  | 'COUNTRY'
  | 'CITY'
  | 'ZONE'
  | 'MERCHANT_TYPE'
  | 'MERCHANT'
  | 'BRANCH';
export interface I18nText {
  fr: string;
  en: string;
}
export interface RuleDefinition {
  key: string;
  group: string;
  type: 'integer' | 'duration' | 'percentage' | 'boolean' | 'enum' | 'list' | 'money' | 'notice';
  label: I18nText;
  description: I18nText;
  default: unknown;
  scopes: ScopeLevel[];
  permission: string;
  requiresSecondApproval: boolean;
  allowTimeWindows?: boolean;
  min?: number;
  max?: number;
  minMinor?: string;
  maxMinor?: string;
  options?: string[];
  unit?: I18nText;
}
export interface TimeWindow {
  days: number[];
  start: string;
  end: string;
}
export type RuleSource =
  | { kind: 'default' }
  | {
      kind: 'override';
      level: ScopeLevel;
      scopeId: string;
      version: number;
      changeId: string;
      timeWindow: TimeWindow | null;
    };
export interface ResolvedRule {
  key: string;
  value: unknown;
  source: RuleSource;
}
export interface RuleChange {
  id: string;
  key: string;
  scopeLevel: ScopeLevel;
  scopeId: string;
  windowKey: string;
  timeWindow: TimeWindow | null;
  value: unknown;
  version: number;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  effectiveFrom: string;
  reason: string;
  createdBy: string;
  decidedBy: string | null;
  rollbackOfId: string | null;
  createdAt: string;
}
export interface AuditEntry {
  id: string;
  actorId: string;
  action: string;
  targetId: string;
  reason: string;
  createdAt: string;
  before: unknown;
  after: unknown;
}
export interface City {
  id: string;
  slug: string;
  nameFr: string;
  nameEn: string;
  enabled: boolean;
}
export interface Country {
  code: string;
  nameFr: string;
  nameEn: string;
  currency: string;
  enabled: boolean;
  cities: City[];
}
export interface ModuleRow {
  id: string;
  kind: string;
  name: I18nText;
  whenOff: I18nText;
  dependsOn: string[];
  dependsOnAnyOf?: string[][];
  dependents: string[];
  status: {
    state: 'ON' | 'OFF' | 'DRAIN';
    available: boolean;
    draining: boolean;
    blockedBy: string[];
    source: RuleSource;
  };
}
