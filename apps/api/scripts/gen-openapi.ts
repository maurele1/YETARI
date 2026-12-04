/**
 * Writes the OpenAPI document (§16.51) to packages/api-client/openapi.json.
 * `pnpm gen:api` then generates the typed client from it; CI fails when the
 * committed files are out of date (`pnpm check:openapi`).
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildOpenApi } from '../src/contracts/openapi';
import { API_VERSION } from '../src/contracts/openapi.controller';

const target = join(__dirname, '../../../packages/api-client/openapi.json');
writeFileSync(target, JSON.stringify(buildOpenApi(API_VERSION), null, 2) + '\n');
console.log(`OpenAPI written to ${target}`);
