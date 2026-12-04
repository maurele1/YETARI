import { badRequest } from '../common/errors';
import type { PriceField, PriceTypeDefinition, PriceValue } from './registry';

/** One distance band: up to `upToMeters` of road distance costs `amountMinor`. */
export interface DistanceBand {
  upToMeters: number;
  amountMinor: string;
}

const INT = /^-?\d+$/;

function asMinor(v: unknown): bigint | null {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isSafeInteger(v)) return BigInt(v);
  if (typeof v === 'string' && INT.test(v.trim())) return BigInt(v.trim());
  return null;
}

function invalid(field: string): never {
  throw badRequest('PRICE_INVALID', { field });
}

/**
 * Validates a price value against its definition and returns the canonical
 * form stored in the database (amounts as strings of minor units). Also returns
 * the fields outside their guard range, which need explicit confirmation (§16.38).
 */
export function normalisePriceValue(def: PriceTypeDefinition, input: unknown): { value: PriceValue; outsideGuard: string[] } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('(value)');
  const raw = input as Record<string, unknown>;
  const value: PriceValue = {};
  const outsideGuard: string[] = [];
  for (const f of def.fields) {
    const v = raw[f.name];
    if (v === undefined || v === null || v === '') {
      if (f.optional) {
        value[f.name] = null;
        continue;
      }
      invalid(f.name);
    }
    value[f.name] = normaliseField(f, v, outsideGuard);
  }
  const unknown = Object.keys(raw).filter((k) => !def.fields.some((f) => f.name === k));
  if (unknown.length > 0) invalid(unknown[0] as string);
  return { value, outsideGuard };
}

function normaliseField(f: PriceField, v: unknown, outsideGuard: string[]): unknown {
  switch (f.kind) {
    case 'money': {
      const n = asMinor(v);
      if (n === null || n < f.min || n > f.max) invalid(f.name);
      if (n < f.guardMin || n > f.guardMax) outsideGuard.push(f.name);
      return n.toString();
    }
    case 'bps': {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < f.min || v > f.max) invalid(f.name);
      if (v < f.guardMin || v > f.guardMax) outsideGuard.push(f.name);
      return v;
    }
    case 'integer': {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < f.min || v > f.max) invalid(f.name);
      return v;
    }
    case 'enum': {
      if (typeof v !== 'string' || !f.options.includes(v)) invalid(f.name);
      return v;
    }
    case 'bands': {
      if (!Array.isArray(v) || v.length === 0 || v.length > f.maxBands) invalid(f.name);
      let previous = 0;
      return v.map((b: unknown, i) => {
        const band = b as Partial<{ upToMeters: unknown; amountMinor: unknown }>;
        const up = band?.upToMeters;
        const amount = asMinor(band?.amountMinor);
        if (typeof up !== 'number' || !Number.isInteger(up) || up <= previous || amount === null || amount < 0n) invalid(`${f.name}.${i}`);
        if (amount > f.guardMax) outsideGuard.push(`${f.name}.${i}`);
        previous = up;
        return { upToMeters: up, amountMinor: amount.toString() } satisfies DistanceBand;
      });
    }
  }
}

/**
 * Largest relative change between two values of the same type, in basis points
 * (for the second-approval threshold). A field going from 0 to anything counts
 * as a full (100 %) change; enum changes count as 100 %.
 */
export function maxChangeBps(def: PriceTypeDefinition, before: PriceValue | null, after: PriceValue | null): number {
  const FULL = 10_000; // not-a-rule: 100 % in basis points
  if (!before || !after) return before === after ? 0 : FULL;
  let max = 0;
  for (const f of def.fields) {
    const a = before[f.name];
    const b = after[f.name];
    if (f.kind === 'enum') {
      if (a !== b) max = Math.max(max, FULL);
      continue;
    }
    if (f.kind === 'bands') {
      if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) {
        const amounts = (x: unknown) => ((x as DistanceBand[] | null) ?? []).map((band) => BigInt(band.amountMinor));
        max = Math.max(max, relativeBps(amounts(a), amounts(b)));
      }
      continue;
    }
    if (a === null || a === undefined || b === null || b === undefined) {
      if (a !== b) max = Math.max(max, FULL);
      continue;
    }
    max = Math.max(max, relativeBps([BigInt(a as string | number)], [BigInt(b as string | number)]));
  }
  return max;
}

/** Largest |new − old| / |old| over aligned lists, in basis points (capped at 100 % when old is 0 or lengths differ). */
export function relativeBps(before: readonly bigint[], after: readonly bigint[]): number {
  const FULL = 10_000n; // not-a-rule: 100 % in basis points
  if (before.length !== after.length) return Number(FULL);
  let max = 0n;
  before.forEach((old, i) => {
    const neu = after[i] as bigint;
    if (old === neu) return;
    const abs = (x: bigint) => (x < 0n ? -x : x);
    const change = abs(old) === 0n ? FULL : (abs(neu - old) * FULL) / abs(old);
    if (change > max) max = change;
  });
  return Number(max > FULL ? FULL : max);
}
