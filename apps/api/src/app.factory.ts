import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { createDb, runMigrations, type DbHandle } from './db/client';
import { config } from './config';

/** Membuat aplikasi Nest (dipakai server lokal, Vercel, dan tes). */
export async function createApp(opts: { handle?: DbHandle; migrate?: boolean; logger?: boolean } = {}) {
  const handle = opts.handle ?? (await createDb());
  if (opts.migrate ?? handle.kind === 'pglite') await runMigrations(handle);
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(handle), {
    logger: opts.logger === false ? false : ['error', 'warn', 'log'],
  });
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '6mb' });
  app.setGlobalPrefix('api');
  app.use((_req: unknown, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  if (!config.isProd) app.enableCors({ origin: config.appUrl, credentials: true });
  return { app, handle };
}
