import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NotificationsModule } from './notifications.module';

// Load root monorepo .env if present (Node 20.12+ built-in)
for (const envPath of [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '..', '..', '.env'),
]) {
  if (fs.existsSync(envPath) && typeof (process as any).loadEnvFile === 'function') {
    (process as any).loadEnvFile(envPath);
  }
}

async function bootstrap() {
  const logger = new Logger('NotificationsWorker');
  const app = await NestFactory.createApplicationContext(NotificationsModule, {
    logger: ['error', 'warn', 'log'],
  });
  app.enableShutdownHooks();
  logger.log('Serventica Centralized Notification Worker is running and listening for Supabase events.');
}

bootstrap().catch((err) => {
  console.error('Failed to start NotificationsWorker:', err);
  process.exit(1);
});
