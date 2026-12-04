// CI check (§12.5, §12.8): no missing keys in any language that can be enabled,
// placeholders identical to French, no stray keys, generated index up to date.
// Prepared languages (not yet enabled) only get a completeness report.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const dir = join(root, 'src', 'locales');
const read = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const manifest = read('languages.json');
const fr = read('fr.json');
const frKeys = Object.keys(fr);
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

const problems = [];
try {
  execFileSync(process.execPath, [join(root, 'scripts', 'gen-locales.mjs'), '--check'], { stdio: 'pipe' });
} catch (e) {
  problems.push(String(e.stderr || e.message).trim());
}

const files = readdirSync(dir).filter((f) => /^[a-z]{2}(-[A-Z0-9]{2,3})?\.json$/.test(f));
for (const f of files) {
  const code = f.replace('.json', '');
  if (!manifest.languages.some((l) => l.code === code)) problems.push(`${f}: not listed in languages.json`);
}

for (const lang of manifest.languages) {
  let catalog;
  try {
    catalog = read(`${lang.code}.json`);
  } catch {
    problems.push(`${lang.code}: missing ${lang.code}.json`);
    continue;
  }
  const missing = frKeys.filter((k) => typeof catalog[k] !== 'string' || catalog[k].trim() === '');
  const stray = Object.keys(catalog).filter((k) => !(k in fr));
  const badParams = frKeys.filter((k) => typeof catalog[k] === 'string' && catalog[k] && placeholders(catalog[k]) !== placeholders(fr[k]));
  const pct = (((frKeys.length - missing.length) / frKeys.length) * 100).toFixed(1);
  for (const k of stray) problems.push(`${lang.code}: key "${k}" does not exist in fr.json`);
  for (const k of badParams) problems.push(`${lang.code}: "${k}" must use the same {placeholders} as French`);
  if (lang.status === 'ready') {
    if (missing.length > 0) problems.push(`${lang.code}: ${missing.length} missing key(s), e.g. ${missing.slice(0, 5).join(', ')}`);
    if (!lang.reviewed) problems.push(`${lang.code}: marked ready but not professionally reviewed`);
    console.log(`  ${lang.code}  ${pct} %  ready${lang.reviewed ? ', reviewed' : ''}`);
  } else {
    console.log(`  ${lang.code}  ${pct} %  prepared (cannot be enabled until 100 % and reviewed)`);
  }
}

if (problems.length > 0) {
  console.error(`Translation check failed (${problems.length}):\n${problems.map((p) => `  ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(`Translation check passed: ${frKeys.length} keys.`);
