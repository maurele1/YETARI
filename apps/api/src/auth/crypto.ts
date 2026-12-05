import { Inject, Injectable } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  randomInt,
  scrypt as scryptCb,
  timingSafeEqual,
} from 'node:crypto';
import type { ServerEnv } from '@yetari/config';
import { SERVER_ENV } from '../infra/tokens';

function scrypt(pw: string, salt: Buffer, len: number, opts: { N: number; r: number; p: number }): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(pw, salt, len, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

// Cryptographic parameters are locked protections (secureCodeGeneration, sensitiveDataEncryption), not rules.
const OTP_DIGITS = 6; // not-a-rule: code format shown to users and in SMS templates
const TOKEN_BYTES = 32; // not-a-rule: 256-bit opaque tokens
const SCRYPT_KEYLEN = 32; // not-a-rule: crypto parameter
const SCRYPT_COST = 16384; // not-a-rule: crypto parameter (N)
const SCRYPT_BLOCK = 8; // not-a-rule: crypto parameter (r)
const SCRYPT_SALT_BYTES = 16; // not-a-rule: crypto parameter
const GCM_IV_BYTES = 12; // not-a-rule: AES-GCM nonce size
const TOTP_SECRET_BYTES = 20; // not-a-rule: RFC 4226 recommends 160-bit secrets
const TOTP_STEP_SECONDS = 30; // not-a-rule: RFC 6238 time step, fixed by authenticator apps
const TOTP_DIGITS = 6; // not-a-rule: authenticator app format
const TOTP_DRIFT_STEPS = 1; // not-a-rule: accept one step of clock drift either way
const MS_PER_SECOND = 1000; // not-a-rule: unit conversion
const COUNTER_BYTES = 8; // not-a-rule: 64-bit HOTP counter (RFC 4226)
const LOW_NIBBLE = 0xf; // not-a-rule: RFC 4226 dynamic truncation
const INT31_MASK = 0x7fffffff; // not-a-rule: RFC 4226 dynamic truncation
const BYTE_BITS = 8; // not-a-rule: bit packing
const BYTE_MASK = 0xff; // not-a-rule: bit packing
const B32_BITS = 5; // not-a-rule: base32 group size
const B32_MASK = 31; // not-a-rule: base32 group size
const DECIMAL = 10; // not-a-rule: numeric codes are base 10
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * All secret handling for sign-in (§10.2, §10.4): CSPRNG codes and tokens,
 * HMACs keyed with AUTH_SECRET (so a database leak alone does not reveal
 * codes or tokens), scrypt for PINs, AES-256-GCM for stored secrets, TOTP.
 */
@Injectable()
export class CryptoService {
  private readonly hmacKey: Buffer;
  private readonly encKey: Buffer;

  constructor(@Inject(SERVER_ENV) env: ServerEnv) {
    this.hmacKey = Buffer.from(env.AUTH_SECRET, 'utf8');
    this.encKey = Buffer.from(env.DATA_ENCRYPTION_KEY, 'base64');
  }

  /** Keyed hash with a purpose label, so the same value hashes differently per use. */
  hmac(purpose: string, value: string): string {
    return createHmac('sha256', this.hmacKey).update(`${purpose}\u0000${value}`).digest('base64url');
  }

  equalHmac(purpose: string, value: string, expected: string): boolean {
    const a = Buffer.from(this.hmac(purpose, value));
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  randomToken(): string {
    return randomBytes(TOKEN_BYTES).toString('base64url');
  }

  /** Numeric one-time code from the CSPRNG, uniform over all values. */
  otpCode(digits: number = OTP_DIGITS): string {
    return String(randomInt(0, DECIMAL ** digits)).padStart(digits, '0');
  }

  async hashPin(pin: string): Promise<string> {
    const salt = randomBytes(SCRYPT_SALT_BYTES);
    const hash = await scrypt(pin, salt, SCRYPT_KEYLEN, { N: SCRYPT_COST, r: SCRYPT_BLOCK, p: 1 });
    return ['scrypt', SCRYPT_COST, SCRYPT_BLOCK, salt.toString('base64url'), hash.toString('base64url')].join('$');
  }

  async verifyPin(pin: string, stored: string): Promise<boolean> {
    const [alg, n, r, salt, hash] = stored.split('$');
    if (alg !== 'scrypt' || !n || !r || !salt || !hash) return false;
    const expected = Buffer.from(hash, 'base64url');
    const actual = await scrypt(pin, Buffer.from(salt, 'base64url'), expected.length, {
      N: Number(n),
      r: Number(r),
      p: 1,
    });
    return timingSafeEqual(actual, expected);
  }

  encrypt(plain: string): string {
    const iv = randomBytes(GCM_IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.encKey, iv);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
  }

  decrypt(sealed: string): string {
    const [v, iv, tag, body] = sealed.split('.');
    if (v !== 'v1' || !iv || !tag || !body) throw new Error('Unsupported ciphertext');
    const decipher = createDecipheriv('aes-256-gcm', this.encKey, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  }

  newTotpSecret(): string {
    return base32Encode(randomBytes(TOTP_SECRET_BYTES));
  }

  /**
   * RFC 6238 check. Returns the matched time step (callers refuse a step that
   * is not newer than the last one used, so a code cannot be replayed) or null.
   */
  verifyTotp(secretBase32: string, code: string, at: Date = new Date()): bigint | null {
    if (!new RegExp(`^\\d{${TOTP_DIGITS}}$`).test(code)) return null;
    const key = base32Decode(secretBase32);
    const now = currentStep(at);
    for (let d = -TOTP_DRIFT_STEPS; d <= TOTP_DRIFT_STEPS; d++) {
      const step = now + BigInt(d);
      const a = Buffer.from(totpAt(key, step));
      const b = Buffer.from(code);
      if (a.length === b.length && timingSafeEqual(a, b)) return step;
    }
    return null;
  }

  /** The current code (tests and enrolment checks). */
  totpCode(secretBase32: string, at: Date = new Date()): string {
    return totpAt(base32Decode(secretBase32), currentStep(at));
  }
}

function currentStep(at: Date): bigint {
  return BigInt(Math.floor(at.getTime() / MS_PER_SECOND / TOTP_STEP_SECONDS));
}

function totpAt(key: Buffer, step: bigint): string {
  const msg = Buffer.alloc(COUNTER_BYTES);
  msg.writeBigUInt64BE(step);
  const h = createHmac('sha1', key).update(msg).digest();
  const offset = (h[h.length - 1] as number) & LOW_NIBBLE;
  const bin = h.readUInt32BE(offset) & INT31_MASK;
  return String(bin % DECIMAL ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = ((value << BYTE_BITS) | byte) >>> 0;
    bits += BYTE_BITS;
    while (bits >= B32_BITS) {
      out += BASE32[(value >>> (bits - B32_BITS)) & B32_MASK];
      bits -= B32_BITS;
    }
  }
  if (bits > 0) out += BASE32[(value << (B32_BITS - bits)) & B32_MASK];
  return out;
}

function base32Decode(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const idx = BASE32.indexOf(ch);
    if (idx < 0) throw new Error('Invalid base32');
    value = ((value << B32_BITS) | idx) >>> 0;
    bits += B32_BITS;
    if (bits >= BYTE_BITS) {
      out.push((value >>> (bits - BYTE_BITS)) & BYTE_MASK);
      bits -= BYTE_BITS;
    }
  }
  return Buffer.from(out);
}
