// Checks that every message the products can show has a French (reference)
// translation (§12.8): keys used in app code, API error codes, notification,
// SMS and receipt keys. Run in CI with `pnpm check:i18n`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const fr = JSON.parse(readFileSync(join(root, 'packages/i18n/src/locales/fr.json'), 'utf8'));
const keys = Object.keys(fr);
const problems = [];

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '.next' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx|mjs)$/.test(name) && !name.endsWith('.gen.ts') && !name.endsWith('.d.ts')) yield p;
  }
}

const sources = ['apps/customer', 'apps/partner', 'apps/rider', 'apps/driver', 'apps/admin/src', 'packages/ui/src'].map((d) => join(root, d));
for (const dir of sources) {
  let files;
  try {
    files = [...walk(dir)];
  } catch {
    continue;
  }
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    const where = relative(root, f);
    // t('literal.key') and t("literal.key")
    for (const m of text.matchAll(/\bt\(\s*['"]([a-zA-Z][\w.-]*)['"]/g)) if (!(m[1] in fr)) problems.push(`${where}: missing key "${m[1]}"`);
    // t(`prefix.${x}`): at least one key must start with the prefix
    for (const m of text.matchAll(/\bt\(\s*`([a-zA-Z][\w.-]*\.)\$\{/g)) if (!keys.some((k) => k.startsWith(m[1]))) problems.push(`${where}: no key starts with "${m[1]}"`);
  }
}

// API error codes: errors.<CODE> must exist for every literal code the API can answer.
for (const f of walk(join(root, 'apps/api/src'))) {
  const text = readFileSync(f, 'utf8');
  const where = relative(root, f);
  for (const m of text.matchAll(/\b(?:badRequest|conflict|forbidden|notFound|unauthorized|tooMany)\(\s*'([A-Z][A-Z0-9_]+)'/g)) if (!(`errors.${m[1]}` in fr)) problems.push(`${where}: missing errors.${m[1]}`);
  for (const m of text.matchAll(/\bcode: '([A-Z][A-Z0-9_]+)'/g)) if (!(`errors.${m[1]}` in fr)) problems.push(`${where}: missing errors.${m[1]}`);
  // Server-sent texts (notifications, SMS, receipts) use literal keys.
  for (const m of text.matchAll(/['"`]((?:notify|sms|receipt|email)\.[a-zA-Z][\w.]*)['"`]/g)) if (!(m[1] in fr)) problems.push(`${where}: missing ${m[1]}`);
}

if (problems.length > 0) {
  console.error([...new Set(problems)].join('\n'));
  console.error(`\nTranslation usage check failed: ${new Set(problems).size} problem(s).`);
  process.exit(1);
}
console.log('Translation usage check passed: every key used by the apps and the API exists in French (and, by the catalogue check, in every ready language).');
