import { describe, expect, it } from 'vitest';
import { assertPinFormat } from '../../src/auth/auth.service';
import { CryptoService } from '../../src/auth/crypto';
import { normaliseEmail, normalisePhone } from '../../src/auth/identity';
import { ALL_PERMISSIONS, isKnownPermission, POSITION_TEMPLATES, WILDCARD } from '../../src/auth/permissions';
import { assertCan, can, type Principal, type StaffGrant } from '../../src/auth/principal';
import { liveMemberships } from '../../src/auth/session.service';
import type { ServerEnv } from '@yetari/config';

const crypto = new CryptoService({ AUTH_SECRET: 'unit-test-secret-0123456789abcdef0123', DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64') } as ServerEnv);

// RFC 6238 appendix B test secret ("12345678901234567890") in base32.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('CryptoService', () => {
  it('matches the RFC 6238 SHA-1 test vectors (last 6 digits)', () => {
    const vectors: [number, string][] = [
      [59, '287082'],
      [1111111109, '081804'],
      [1111111111, '050471'],
      [1234567890, '005924'],
      [2000000000, '279037'],
    ];
    for (const [t, code] of vectors) expect(crypto.totpCode(RFC_SECRET, new Date(t * 1000))).toBe(code);
  });

  it('accepts one step of clock drift and returns the matched step', () => {
    const at = new Date(1111111111 * 1000);
    const prev = crypto.totpCode(RFC_SECRET, new Date(at.getTime() - 30_000));
    expect(crypto.verifyTotp(RFC_SECRET, prev, at)).toBe(BigInt(Math.floor(1111111111 / 30)) - 1n);
    const old = crypto.totpCode(RFC_SECRET, new Date(at.getTime() - 90_000));
    expect(crypto.verifyTotp(RFC_SECRET, old, at)).toBeNull();
    expect(crypto.verifyTotp(RFC_SECRET, '12345', at)).toBeNull();
  });

  it('round-trips a generated TOTP secret', () => {
    const s = crypto.newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(crypto.verifyTotp(s, crypto.totpCode(s))).not.toBeNull();
  });

  it('separates HMACs by purpose and compares in constant time', () => {
    expect(crypto.hmac('access', 'x')).not.toBe(crypto.hmac('refresh', 'x'));
    expect(crypto.equalHmac('access', 'x', crypto.hmac('access', 'x'))).toBe(true);
    expect(crypto.equalHmac('access', 'y', crypto.hmac('access', 'x'))).toBe(false);
  });

  it('makes 6-digit codes and 256-bit tokens', () => {
    for (let i = 0; i < 50; i++) expect(crypto.otpCode()).toMatch(/^\d{6}$/);
    expect(Buffer.from(crypto.randomToken(), 'base64url')).toHaveLength(32);
  });

  it('hashes PINs with scrypt and a random salt', async () => {
    const a = await crypto.hashPin('2580');
    const b = await crypto.hashPin('2580');
    expect(a).not.toBe(b);
    expect(await crypto.verifyPin('2580', a)).toBe(true);
    expect(await crypto.verifyPin('2581', a)).toBe(false);
    expect(await crypto.verifyPin('2580', 'garbage')).toBe(false);
  });

  it('encrypts with AES-GCM and detects tampering', () => {
    const sealed = crypto.encrypt('secret');
    expect(sealed).not.toContain('secret');
    expect(crypto.decrypt(sealed)).toBe('secret');
    const parts = sealed.split('.');
    parts[3] = Buffer.from('xxxxxx').toString('base64url');
    expect(() => crypto.decrypt(parts.join('.'))).toThrow();
  });
});

describe('PIN format (§16.20)', () => {
  it('accepts 4–6 digits that are not trivial', () => {
    for (const pin of ['2580', '13579', '902741']) expect(() => assertPinFormat(pin)).not.toThrow();
    for (const pin of ['123', '1234567', '12a4']) expect(() => assertPinFormat(pin)).toThrow(/PIN_FORMAT/);
    for (const pin of ['0000', '1234', '7890', '9876', '3210', '55555']) expect(() => assertPinFormat(pin)).toThrow(/PIN_TOO_SIMPLE/);
  });
});

describe('identifiers', () => {
  const cm = { code: 'CM', callingCode: '+237', phoneNumberPattern: '^[26]\\d{8}$' };
  it('normalises Cameroon numbers to E.164', () => {
    expect(normalisePhone('6 71 23 45 67', cm)).toBe('+237671234567');
    expect(normalisePhone('+237 671-234-567', cm)).toBe('+237671234567');
    expect(normalisePhone('00237671234567', cm)).toBe('+237671234567');
    expect(() => normalisePhone('+33671234567', cm)).toThrow(/PHONE_INVALID/);
    expect(() => normalisePhone('71234567', cm)).toThrow(/PHONE_INVALID/);
  });
  it('lower-cases e-mails and rejects malformed ones', () => {
    expect(normaliseEmail('  Ana@Example.COM ')).toBe('ana@example.com');
    expect(() => normaliseEmail('ana@')).toThrow(/EMAIL_INVALID/);
  });
});

describe('permissions', () => {
  const grant = (g: Partial<StaffGrant>): StaffGrant => ({
    membershipId: 'm',
    roleKey: 'r',
    permissions: new Set(),
    scopeType: 'PLATFORM',
    scopeId: '*',
    countryCode: null,
    moneyLimits: {},
    ...g,
  });
  const principal = (staff: StaffGrant[]): Principal => ({
    userId: 'u',
    sessionId: 's',
    app: 'admin',
    displayName: null,
    preferredLanguage: 'fr',
    countryCode: null,
    memberships: [],
    staff,
    legalPending: [],
    stepUpAt: null,
    sessionCreatedAt: new Date(),
    sessionMethod: 'SMS+TOTP',
    ip: null,
  });

  it('checks permission and scope', () => {
    const p = principal([grant({ permissions: new Set(['orders.VIEW']), scopeType: 'CITY', scopeId: 'douala', countryCode: 'CM' })]);
    expect(can(p, 'orders.VIEW')).toBe(true);
    expect(can(p, 'orders.VIEW', { countryCode: 'CM', cityId: 'douala' })).toBe(true);
    expect(can(p, 'orders.VIEW', { countryCode: 'CM' })).toBe(false); // a city grant never covers the whole country
    expect(can(p, 'orders.VIEW', {})).toBe(false);
    expect(() => assertCan(p, 'orders.VIEW', { countryCode: 'CM', cityId: 'yaounde' })).toThrow(/OUT_OF_SCOPE/);
    expect(() => assertCan(p, 'orders.EDIT')).toThrow(/FORBIDDEN/);
  });

  it('gives the Owner everything and customers nothing', () => {
    const owner = principal([grant({ permissions: new Set([WILDCARD]) })]);
    expect(can(owner, 'finance.APPROVE', { countryCode: 'SN' })).toBe(true);
    expect(can(principal([]), 'orders.VIEW')).toBe(false);
  });

  it('positions use only catalogue permissions', () => {
    for (const pos of POSITION_TEMPLATES) for (const perm of pos.permissions) expect(isKnownPermission(perm), `${pos.key}: ${perm}`).toBe(true);
    expect(ALL_PERMISSIONS.every((p) => /^[a-z][A-Za-z]*\.(VIEW|EDIT|APPROVE|EXPORT)$/.test(p))).toBe(true);
    expect(isKnownPermission('orders.DESTROY')).toBe(false);
  });

  it('memberships stop at their end date', () => {
    const now = new Date('2026-12-04T12:00:00Z');
    const rows = [
      { status: 'ACTIVE', endsAt: null },
      { status: 'ACTIVE', endsAt: new Date('2026-12-04T11:59:59Z') },
      { status: 'ACTIVE', endsAt: new Date('2026-12-04T12:00:01Z') },
      { status: 'SUSPENDED', endsAt: null },
    ];
    expect(liveMemberships(rows, now)).toEqual([rows[0], rows[2]]);
  });
});
