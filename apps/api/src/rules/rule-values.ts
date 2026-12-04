import type { RuleDefinition, RuleValue, ScopeLevel, TimeWindow } from './registry';

export class RuleValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuleValidationError';
  }
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const INT_STRING = /^-?\d+$/;

/**
 * Validates a value against its registry definition (type, min/max, options).
 * `null` means "clear this override" and is accepted for any rule except at
 * PLATFORM level, where it restores the registry default.
 */
export function validateRuleValue(def: RuleDefinition, value: unknown): RuleValue | null {
  if (value === null) return null;
  switch (def.type) {
    case 'integer':
    case 'duration':
    case 'percentage':
      if (!isInt(value)) throw new RuleValidationError(`${def.key}: expected a whole number`);
      if (value < def.min || value > def.max) {
        throw new RuleValidationError(`${def.key}: ${value} is outside the allowed range ${def.min}–${def.max}`);
      }
      return value;
    case 'boolean':
      if (typeof value !== 'boolean') throw new RuleValidationError(`${def.key}: expected true or false`);
      return value;
    case 'enum':
      if (typeof value !== 'string' || !def.options.includes(value)) {
        throw new RuleValidationError(`${def.key}: expected one of ${def.options.join(', ')}`);
      }
      return value;
    case 'list': {
      if (!Array.isArray(value) || value.some((x) => typeof x !== 'string')) {
        throw new RuleValidationError(`${def.key}: expected a list of strings`);
      }
      if (value.length > def.maxItems) throw new RuleValidationError(`${def.key}: at most ${def.maxItems} items`);
      const options = def.options;
      if (options && options.length > 0 && value.some((x) => !options.includes(x))) {
        throw new RuleValidationError(`${def.key}: items must be among ${options.join(', ')}`);
      }
      return [...new Set(value as string[])];
    }
    case 'money': {
      const amount = (value as { amountMinor?: unknown })?.amountMinor;
      const s = typeof amount === 'number' && Number.isSafeInteger(amount) ? String(amount) : amount;
      if (typeof s !== 'string' || !INT_STRING.test(s)) {
        throw new RuleValidationError(`${def.key}: expected { amountMinor } as a whole number of minor units`);
      }
      const v = BigInt(s);
      if (v < BigInt(def.minMinor) || v > BigInt(def.maxMinor)) {
        throw new RuleValidationError(`${def.key}: ${s} is outside the allowed range ${def.minMinor}–${def.maxMinor}`);
      }
      return { amountMinor: v.toString() };
    }
    case 'notice': {
      const n = value as Record<string, unknown>;
      if (typeof n !== 'object' || typeof n.messageFr !== 'string' || typeof n.messageEn !== 'string') {
        throw new RuleValidationError(`${def.key}: expected { messageFr, messageEn, expectedEndAt }`);
      }
      if (!n.messageFr.trim() || !n.messageEn.trim()) {
        throw new RuleValidationError(`${def.key}: both French and English messages are required`);
      }
      const end = n.expectedEndAt ?? null;
      if (end !== null && (typeof end !== 'string' || Number.isNaN(Date.parse(end)))) {
        throw new RuleValidationError(`${def.key}: expectedEndAt must be an ISO date or null`);
      }
      return { messageFr: n.messageFr.trim(), messageEn: n.messageEn.trim(), expectedEndAt: end as string | null };
    }
  }
}

export function assertScopeAllowed(def: RuleDefinition, level: ScopeLevel): void {
  if (!def.scopes.includes(level)) {
    throw new RuleValidationError(`${def.key} cannot be set at ${level} level (allowed: ${def.scopes.join(', ')})`);
  }
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAYS_PER_WEEK = 7; // not-a-rule: calendar constant
const MINUTES_PER_HOUR = 60; // not-a-rule: calendar constant

/** Validates a time window and returns its canonical stream key ("" = no window). */
export function normaliseTimeWindow(def: RuleDefinition, w: unknown): { window: TimeWindow | null; windowKey: string } {
  if (w === null || w === undefined) return { window: null, windowKey: '' };
  if (!def.allowTimeWindows) throw new RuleValidationError(`${def.key} does not support time rules`);
  const tw = w as Partial<TimeWindow>;
  const days = Array.isArray(tw.days) ? [...new Set(tw.days)].sort((a, b) => a - b) : [];
  if (days.length === 0 || days.some((d) => !isInt(d) || d < 1 || d > DAYS_PER_WEEK)) {
    throw new RuleValidationError('Time window days must be ISO weekdays 1–7');
  }
  if (typeof tw.start !== 'string' || typeof tw.end !== 'string' || !HHMM.test(tw.start) || !HHMM.test(tw.end)) {
    throw new RuleValidationError('Time window start/end must be HH:MM');
  }
  if (tw.start === tw.end) throw new RuleValidationError('Time window start and end must differ');
  const window: TimeWindow = { days, start: tw.start, end: tw.end };
  return { window, windowKey: `${days.join(',')}@${tw.start}-${tw.end}` };
}

/** Local weekday (1–7) and minutes since midnight of `at` in `timeZone`. */
export function localClock(at: Date, timeZone: string): { weekday: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday')) + 1;
  return { weekday, minutes: Number(get('hour')) * MINUTES_PER_HOUR + Number(get('minute')) };
}

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * MINUTES_PER_HOUR + Number(hhmm.slice(3, 5)); // not-a-rule: HH:MM offsets

/**
 * Whether `at` falls inside the window in `timeZone`. Overnight windows
 * (end < start) belong to the day they start: Fri 22:00–02:00 covers Saturday 01:00.
 */
export function windowMatches(w: TimeWindow, at: Date, timeZone: string): boolean {
  const { weekday, minutes } = localClock(at, timeZone);
  const start = toMinutes(w.start);
  const end = toMinutes(w.end);
  if (start < end) return w.days.includes(weekday) && minutes >= start && minutes < end;
  const previousDay = weekday === 1 ? DAYS_PER_WEEK : weekday - 1;
  return (w.days.includes(weekday) && minutes >= start) || (w.days.includes(previousDay) && minutes < end);
}
