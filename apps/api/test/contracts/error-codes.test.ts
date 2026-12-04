import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Every stable error code the API can return has a French and English message (§2: no hard-coded text). */
const SRC = join(__dirname, '../../src');
const LOCALES = join(__dirname, '../../../../packages/i18n/src/locales');
const CODE = /(?:badRequest|conflict|forbidden|notFound|tooMany|unauthorized)\(\s*'([A-Z_]+)'|(?:code|error):\s*'([A-Z][A-Z_]+)'|\?\s*'(QUOTE_[A-Z_]+)'\s*:\s*'(QUOTE_[A-Z_]+)'/g;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'generated' ? [] : files(p);
    return p.endsWith('.ts') ? [p] : [];
  });
}

describe('error codes', () => {
  const codes = new Set<string>();
  for (const f of files(SRC)) for (const m of readFileSync(f, 'utf8').matchAll(CODE)) for (const c of m.slice(1)) if (c) codes.add(c);

  it.each(['fr', 'en'])('all have a %s message', (lang) => {
    const messages = JSON.parse(readFileSync(join(LOCALES, `${lang}.json`), 'utf8')) as Record<string, string>;
    expect(codes.size).toBeGreaterThan(50);
    expect([...codes].filter((c) => !messages[`errors.${c}`]).sort()).toEqual([]);
  });
});
