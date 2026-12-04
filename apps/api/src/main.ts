import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loadServerEnv } from '@yetari/config';
import { AppModule } from './app.module';
import { loadLocalEnvFile } from './load-env';

loadLocalEnvFile();

async function bootstrap() {
  const env = loadServerEnv();
  const app = await NestFactory.create(AppModule, {
    logger:
      env.LOG_LEVEL === 'debug' ? ['debug', 'log', 'warn', 'error'] : ['log', 'warn', 'error'],
  });
  app.enableCors({ origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : false });
  app.enableShutdownHooks();
  await app.listen(env.API_PORT);
  Logger.log(`Yetari API (${env.APP_ENV}) listening on :${env.API_PORT}`, 'Bootstrap');
}

void bootstrap();
