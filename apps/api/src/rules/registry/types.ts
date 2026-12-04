import type { ScopeLevel } from '../../generated/prisma/enums';

export type { ScopeLevel };

/** Rule groups (§16.39). Every rule belongs to exactly one. */
export const RULE_GROUPS = [
  'services',
  'zones',
  'orders',
  'scheduling',
  'dispatch',
  'cancellations',
  'capacity',
  'partnerQuality',
  'money',
  'safety',
  'support',
  'security',
  'privacy',
  'notifications',
  'loyalty',
] as const;
export type RuleGroup = (typeof RULE_GROUPS)[number];

export interface I18nText {
  fr: string;
  en: string;
}

interface BaseRule<TType extends string, TValue> {
  key: string;
  group: RuleGroup;
  type: TType;
  label: I18nText;
  description: I18nText;
  default: TValue;
  /** Scope levels where an override may be set (PLATFORM = the default row). */
  scopes: readonly ScopeLevel[];
  /** Permission required to change it (enforced with real roles from step 1.3). */
  permission: string;
  /** A second, different staff member must approve changes (§16.39). */
  requiresSecondApproval: boolean;
  /** Whether values may be limited to days/hours ("time rules"). */
  allowTimeWindows?: boolean;
}

/** Whole number with a unit (e.g. metres, attempts, XAF step). */
export interface IntegerRule extends BaseRule<'integer', number> {
  min: number;
  max: number;
  unit?: I18nText;
}
/** Duration in seconds. */
export interface DurationRule extends BaseRule<'duration', number> {
  min: number;
  max: number;
}
/** Percentage in basis points (10000 = 100 %). */
export interface PercentageRule extends BaseRule<'percentage', number> {
  min: number;
  max: number;
}
export type BooleanRule = BaseRule<'boolean', boolean>;
export interface EnumRule extends BaseRule<'enum', string> {
  options: readonly string[];
}
export interface ListRule extends BaseRule<'list', string[]> {
  /** Allowed items; empty = free text items. */
  options?: readonly string[];
  maxItems: number;
}
/**
 * Amount in minor units of the scope's country currency (§4). Only settable at
 * COUNTRY level or below, so the currency is always known; never at PLATFORM.
 */
export interface MoneyRule extends BaseRule<'money', { amountMinor: string }> {
  minMinor: string;
  maxMinor: string;
}
/** Maintenance notice for a whole app (§16.52). */
export type NoticeRule = BaseRule<
  'notice',
  { messageFr: string; messageEn: string; expectedEndAt: string | null } | null
>;

export type RuleDefinition =
  | IntegerRule
  | DurationRule
  | PercentageRule
  | BooleanRule
  | EnumRule
  | ListRule
  | MoneyRule
  | NoticeRule;

export type RuleValue = RuleDefinition['default'];

export interface TimeWindow {
  /** ISO weekdays 1 (Monday) … 7 (Sunday). */
  days: number[];
  /** Local time "HH:MM" in the scope's time zone. end < start means overnight. */
  start: string;
  end: string;
}
