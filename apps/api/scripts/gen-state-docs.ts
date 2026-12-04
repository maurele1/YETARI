/** Writes docs/state-machines.md from the transition tables (see src/orders/state/docs.ts). */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderStateMachinesDoc } from '../src/orders/state/docs';

const target = join(__dirname, '../../../docs/state-machines.md');
writeFileSync(target, renderStateMachinesDoc());
console.log(`Written ${target}`);
