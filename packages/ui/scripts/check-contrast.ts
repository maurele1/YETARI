/**
 * CI contrast check (§2B.1): every allowed token pair must meet WCAG AA,
 * and every forbidden pair must really fail (so nobody "fixes" the list).
 * Exit code 1 on any violation.
 */
import { allowedPairs, contrastRatio, forbiddenPairs, AA_TEXT } from '../src/tokens';

let failed = 0;
for (const p of allowedPairs) {
  const ratio = contrastRatio(p.fg, p.bg);
  const ok = ratio >= p.min;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${ratio.toFixed(2)}:1  (min ${p.min})  ${p.name}`);
}
for (const p of forbiddenPairs) {
  const ratio = contrastRatio(p.fg, p.bg);
  const ok = ratio < AA_TEXT;
  if (!ok) failed++;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${ratio.toFixed(2)}:1  forbidden (must stay < ${AA_TEXT})  ${p.name}`,
  );
}
if (failed > 0) {
  console.error(`\n${failed} contrast check(s) failed.`);
  process.exit(1);
}
console.log('\nAll contrast checks passed.');
