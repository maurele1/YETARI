import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Local development only: load the repo-root .env if present. Staging and
 * production receive real environment variables from the host and have no
 * .env file. Variables already set in the environment always win.
 */
export function loadLocalEnvFile(): void {
  const file = resolve(__dirname, '../../../.env');
  if (existsSync(file)) process.loadEnvFile(file);
}
