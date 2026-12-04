/**
 * CI check (§16.39): "CI fails if code reads a business constant that is not in the registry."
 *
 * 1. Every string literal that looks like a rule key (module.*, flag.*, orders.*, …) must be
 *    registered in src/rules/registry.
 * 2. Business code may not contain magic numbers: in BUSINESS_DIRS, any numeric literal other
 *    than 0, 1 or -1 fails, unless its line carries `// not-a-rule: <why>` (e.g. an HTTP status,
 *    an SRID, a unit conversion). Timers, limits, thresholds and prices belong in the Rules or
 *    Pricing center.
 *
 * Run: pnpm --filter @yetari/api check:constants
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { isRegisteredRule, RULE_GROUPS } from '../src/rules/registry';

const ROOT = resolve(__dirname, '..');
const SRC = join(ROOT, 'src');

/** Folders that hold business logic. New business modules must be added here. */
const BUSINESS_DIRS = ['src/rules', 'src/switches', 'src/orders', 'src/pricing', 'src/dispatch', 'src/payments', 'src/ledger', 'src/catalogue'];
/** Files that legitimately declare constants. */
const EXEMPT_FILES = ['src/rules/registry/', 'src/rules/locked-protections.ts'];

const KEY_PREFIXES = ['module', 'flag', 'app', ...RULE_GROUPS];
const KEY_PATTERN = new RegExp(`^(${KEY_PREFIXES.join('|')})\\.[a-zA-Z][a-zA-Z0-9]*(\\.[a-zA-Z][a-zA-Z0-9]*)*$`);
const ALLOWED_NUMBERS = new Set(['0', '1', '-1']);
const EXEMPT_COMMENT = /\/\/\s*not-a-rule:\s*\S/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === 'generated' || name === 'node_modules') return [];
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const problems: string[] = [];

for (const file of walk(SRC)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (EXEMPT_FILES.some((e) => rel.startsWith(e))) continue;
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const isBusiness = BUSINESS_DIRS.some((d) => rel.startsWith(`${d}/`));

  const visit = (node: ts.Node) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
    const where = `${rel}:${line + 1}`;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const parent = node.parent;
      const isImport = parent && (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent));
      if (!isImport && KEY_PATTERN.test(node.text) && !isRegisteredRule(node.text)) {
        problems.push(`${where}  unregistered rule key "${node.text}" (declare it in src/rules/registry)`);
      }
    }
    if (isBusiness && ts.isNumericLiteral(node)) {
      const parent = node.parent;
      const negative = parent && ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.MinusToken;
      const literal = `${negative ? '-' : ''}${node.text}`;
      const inEnumOrType = parent && (ts.isLiteralTypeNode(parent) || ts.isEnumMember(parent));
      if (!ALLOWED_NUMBERS.has(literal) && !inEnumOrType && !EXEMPT_COMMENT.test(lines[line] ?? '')) {
        problems.push(`${where}  magic number ${literal} in business code (use the Rules/Pricing center, or add "// not-a-rule: <why>")`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

if (problems.length > 0) {
  console.error(`Business-constant check failed (${problems.length}):\n${problems.map((p) => `  ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('Business-constant check passed: every rule key is registered and business code has no magic numbers.');
