/**
 * Creates the first Owner invitation (§16.25) when no Owner exists yet, and
 * prints the link. The person then sets up two-step verification and accepts
 * the staff terms through the admin dashboard, like every other team member.
 *
 *   pnpm --filter @yetari/api build && pnpm --filter @yetari/api staff:bootstrap-owner -- --name "Marc" --phone 677123456
 *   pnpm --filter @yetari/api build && pnpm --filter @yetari/api staff:bootstrap-owner -- --name "Marc" --email marc@example.com
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { loadLocalEnvFile } from '../load-env';
import { TeamService } from '../team/team.service';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  loadLocalEnvFile();
  const name = arg('name');
  const phone = arg('phone');
  const email = arg('email');
  if (!name || (!phone && !email)) {
    console.error('Usage: staff:bootstrap-owner -- --name "<name>" (--phone <number> | --email <address>) [--language fr|en]');
    process.exit(1);
  }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const r = await app.get(TeamService).bootstrapOwnerInvite({ displayName: name, phone, email, language: arg('language') });
    console.log(`Owner invitation created. Open this link before ${r.expiresAt.toISOString()}:\n${r.link}`);
  } finally {
    await app.close();
  }
}

main().catch((e) => {
  console.error(e?.response?.code ?? e?.message ?? e);
  process.exit(1);
});
